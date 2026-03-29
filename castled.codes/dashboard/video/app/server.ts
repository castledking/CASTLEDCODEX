import express from "express";
import { createServer as createViteServer } from "vite";
import multer from "multer";
import path from "path";
import fs from "fs";
import ffmpeg from "fluent-ffmpeg";
import ffmpegStatic from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

if (ffmpegStatic) {
  ffmpeg.setFfmpegPath(ffmpegStatic);
} else {
  console.error("CRITICAL: ffmpeg-static could not find a valid ffmpeg binary for this platform.");
}
ffmpeg.setFfprobePath(ffprobeStatic.path);

const UPLOADS_DIR = path.join(__dirname, "temp_uploads");
const PROCESSED_DIR = path.join(__dirname, "temp_processed");

// Ensure directories exist
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR);
if (!fs.existsSync(PROCESSED_DIR)) fs.mkdirSync(PROCESSED_DIR);

// Periodic cleanup (every hour)
setInterval(() => {
  const now = Date.now();
  const oneHour = 60 * 60 * 1000;
  
  [UPLOADS_DIR, PROCESSED_DIR].forEach(dir => {
    fs.readdir(dir, (err, files) => {
      if (err) return;
      files.forEach(file => {
        const filePath = path.join(dir, file);
        fs.stat(filePath, (err, stats) => {
          if (err) return;
          if (now - stats.mtimeMs > oneHour) {
            fs.unlink(filePath, () => {});
          }
        });
      });
    });
  });
}, 60 * 60 * 1000);

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (req, file, cb) => {
    cb(null, Date.now() + "-" + file.originalname);
  },
});

const upload = multer({ storage });

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT || 3000);

  app.use(express.json());

  // API Routes
  app.post("/api/transform", upload.single("video"), (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: "No video uploaded" });
    }

    const inputPath = req.file.path;
    const outputFilename = `transformed-${Date.now()}.mp4`;
    const outputPath = path.join(PROCESSED_DIR, outputFilename);

    const options = JSON.parse(req.body.options || "{}");
    
    let command = ffmpeg(inputPath);
    const ffmpegLogs: string[] = [];

    // Apply transformations
    
    // 1. Mirroring (Horizontal flip)
    if (options.mirror) {
      command = command.videoFilters("hflip");
    }

    // 2. Speed adjustment (e.g., 1.05x)
    // setpts for video, atempo for audio
    if (options.speed && options.speed !== 1) {
      const videoSpeed = 1 / options.speed;
      command = command.videoFilters(`setpts=${videoSpeed}*PTS`);
      // atempo only supports 0.5 to 2.0. For more, chain them.
      command = command.audioFilters(`atempo=${options.speed}`);
    }

    // 3. Color grading / Brightness / Contrast
    // eq filter: brightness, contrast, saturation, gamma
    if (options.brightness || options.contrast) {
      const b = options.brightness || 0; // -1.0 to 1.0
      const c = options.contrast || 1;   // -1000 to 1000
      command = command.videoFilters(`eq=brightness=${b}:contrast=${c}`);
    }

    // 4. Slight Zoom / Crop
    if (options.zoom) {
      // zoompan is complex, let's use a simple crop/scale for "zoom"
      // crop=w:h:x:y
      command = command.videoFilters(`scale=iw*1.1:-1,crop=iw/1.1:ih/1.1`);
    }

    // 5. Noise / Grain
    if (options.noise) {
      command = command.videoFilters("noise=alls=20:allf=t+u");
    }

    command
      .on("start", (cmd) => {
        console.log("FFmpeg started:", cmd);
      })
      .on("stderr", (line) => {
        ffmpegLogs.push(line);
      })
      .on("error", (err) => {
        console.error("FFmpeg error:", err);
        const details = ffmpegLogs.slice(-4).join(" ").trim();
        res.status(500).json({ error: details || err.message || "Video processing failed" });
        // Cleanup
        if (fs.existsSync(inputPath)) fs.unlinkSync(inputPath);
      })
      .on("end", () => {
        console.log("FFmpeg finished");
        res.json({ 
          success: true, 
          downloadUrl: `/api/download/${outputFilename}` 
        });
        // Cleanup input
        if (fs.existsSync(inputPath)) fs.unlinkSync(inputPath);
      })
      .save(outputPath);
  });

  app.get("/api/download/:filename", (req, res) => {
    const filePath = path.join(PROCESSED_DIR, req.params.filename);
    if (fs.existsSync(filePath)) {
      res.download(filePath, (err) => {
        if (!err) {
          // Optional: delete after download
          // fs.unlinkSync(filePath);
        }
      });
    } else {
      res.status(404).send("File not found");
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(__dirname, "dist")));
    app.get("*", (req, res) => {
      res.sendFile(path.join(__dirname, "dist", "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer().catch(err => {
  console.error("Failed to start server:", err);
});
