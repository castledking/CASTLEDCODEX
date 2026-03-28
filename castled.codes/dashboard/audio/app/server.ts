import express from "express";
import { createServer as createViteServer } from "vite";
import multer from "multer";
import ffmpeg from "fluent-ffmpeg";
import ffmpegStatic from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import os from "os";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Set ffmpeg and ffprobe paths
if (ffmpegStatic) {
  ffmpeg.setFfmpegPath(ffmpegStatic);
} else {
  console.error("CRITICAL: ffmpeg-static could not find a valid ffmpeg binary for this platform.");
}
ffmpeg.setFfprobePath(ffprobeStatic.path);

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT || 3000);

  // Increase limits for large video uploads
  app.use(express.json({ limit: "200mb" }));
  app.use(express.urlencoded({ limit: "200mb", extended: true }));

  // Ensure uploads directory exists
  const uploadDir = path.join(os.tmpdir(), "video-audio-merger");
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }

  const storage = multer.diskStorage({
    destination: (req, file, cb) => {
      cb(null, uploadDir);
    },
    filename: (req, file, cb) => {
      cb(null, `${Date.now()}-${file.originalname}`);
    },
  });

  const upload = multer({ 
    storage,
    limits: { fileSize: 200 * 1024 * 1024 } // 200MB limit
  });

  // API Route: Process Video and Audio
  app.post("/api/process", upload.fields([
    { name: "video", maxCount: 1 },
    { name: "audio", maxCount: 1 }
  ]), async (req, res) => {
    const files = req.files as { [fieldname: string]: Express.Multer.File[] };
    
    if (!files || !files.video || !files.audio) {
      return res.status(400).json({ error: "Missing video or audio file." });
    }

    const videoFile = files.video[0];
    const audioFile = files.audio[0];
    const trimMode = req.body.trimMode || "start";
    console.log(`Processing request: trimMode=${trimMode}, video=${videoFile.originalname}, audio=${audioFile.originalname}`);

    const outputFilename = `output-${Date.now()}.mp4`;
    const outputPath = path.join(uploadDir, outputFilename);

    try {
      // 1. Get durations
      const { videoDuration, audioDuration } = await new Promise<{ videoDuration: number, audioDuration: number }>((resolve, reject) => {
        ffmpeg.ffprobe(videoFile.path, (err, videoMetadata) => {
          if (err) {
            console.error("ffprobe video error:", err);
            return reject(err);
          }
          ffmpeg.ffprobe(audioFile.path, (err, audioMetadata) => {
            if (err) {
              console.error("ffprobe audio error:", err);
              return reject(err);
            }
            
            const vDur = parseFloat(String(videoMetadata.format.duration || 0));
            const aDur = parseFloat(String(audioMetadata.format.duration || 0));
            
            console.log(`Durations: video=${vDur}s, audio=${aDur}s`);
            
            resolve({
              videoDuration: isNaN(vDur) ? 0 : vDur,
              audioDuration: isNaN(aDur) ? 0 : aDur
            });
          });
        });
      });

      if (audioDuration === 0) {
        throw new Error("Could not determine audio duration.");
      }

      // 2. Process video
      // We want to:
      // - Replace audio
      // - Trim video to audio duration (either from start or end)
      // - Fade out video to black in the last 1 second
      const fadeDuration = 1;
      const fadeStart = Math.max(0, audioDuration - fadeDuration);
      
      let videoSeek = 0;
      if (trimMode === "end" && videoDuration > audioDuration) {
        videoSeek = videoDuration - audioDuration;
      }

      await new Promise((resolve, reject) => {
        ffmpeg(videoFile.path)
          .setStartTime(videoSeek) // Seek to the correct part of the video
          .input(audioFile.path)
          .outputOptions([
            "-map 0:v:0", // Take video from first input
            "-map 1:a:0", // Take audio from second input
            "-shortest",  // End when the shortest stream ends
            `-t ${audioDuration}`, // Trim to audio duration
            `-vf fade=t=out:st=${fadeStart}:d=${fadeDuration}` // Fade out video
          ])
          .on("start", (commandLine) => {
            console.log("Spawned FFmpeg with command: " + commandLine);
          })
          .on("error", (err) => {
            console.error("FFmpeg error:", err);
            reject(err);
          })
          .on("end", () => {
            console.log("FFmpeg processing finished.");
            resolve(null);
          })
          .save(outputPath);
      });

      // 3. Send the file back
      res.download(outputPath, "processed-video.mp4", (err) => {
        // Cleanup files after download
        try {
          fs.unlinkSync(videoFile.path);
          fs.unlinkSync(audioFile.path);
          // We don't unlink outputPath immediately because download is async
          // but express download callback handles it after it's sent
          setTimeout(() => {
            if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);
          }, 60000); // Cleanup output after 1 minute
        } catch (cleanupErr) {
          console.error("Cleanup error:", cleanupErr);
        }
      });

    } catch (error) {
      console.error("Processing error:", error);
      res.status(500).json({ error: "Internal server error during processing." });
      
      // Cleanup on error
      try {
        if (fs.existsSync(videoFile.path)) fs.unlinkSync(videoFile.path);
        if (fs.existsSync(audioFile.path)) fs.unlinkSync(audioFile.path);
      } catch (cleanupErr) {
        console.error("Cleanup error:", cleanupErr);
      }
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
    // Serve static files in production
    app.use(express.static(path.join(__dirname, "dist")));
    app.get("*", (req, res) => {
      res.sendFile(path.join(__dirname, "dist", "index.html"));
    });
  }

  // Global Error Handler
  app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
    console.error("Global Error Handler:", err);
    res.status(500).json({ 
      error: err.message || "Internal Server Error",
      details: process.env.NODE_ENV !== 'production' ? err.stack : undefined
    });
  });

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
