import React, { useState, useRef } from "react";
import { 
  Upload, 
  Settings, 
  Play, 
  Download, 
  RefreshCw, 
  CheckCircle2, 
  AlertCircle,
  FlipHorizontal,
  Zap,
  Sun,
  Maximize,
  Wind
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";

interface TransformOptions {
  mirror: boolean;
  speed: number;
  brightness: number;
  contrast: number;
  zoom: boolean;
  noise: boolean;
}

export default function App() {
  const [file, setFile] = useState<File | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [options, setOptions] = useState<TransformOptions>({
    mirror: true,
    speed: 1.02,
    brightness: 0.02,
    contrast: 1.05,
    zoom: true,
    noise: false,
  });

  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      setFile(e.target.files[0]);
      setDownloadUrl(null);
      setError(null);
    }
  };

  const handleTransform = async () => {
    if (!file) return;

    setIsProcessing(true);
    setError(null);
    setDownloadUrl(null);

    const formData = new FormData();
    formData.append("video", file);
    formData.append("options", JSON.stringify(options));

    try {
      const response = await fetch("/api/transform", {
        method: "POST",
        body: formData,
      });

      if (!response.ok) {
        const contentType = response.headers.get("content-type");
        if (contentType && contentType.includes("application/json")) {
          const data = await response.json();
          throw new Error(data.error || "Video processing failed.");
        }

        const text = await response.text();
        throw new Error(`Server error (${response.status}): ${text.slice(0, 140)}${text.length > 140 ? "..." : ""}`);
      }

      const data = await response.json();
      setDownloadUrl(data.downloadUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : "An unknown error occurred");
    } finally {
      setIsProcessing(false);
    }
  };

  const reset = () => {
    setFile(null);
    setDownloadUrl(null);
    setError(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  return (
    <div className="min-h-screen bg-transparent flex items-center justify-center p-4 font-sans">
      <div className="w-full max-w-md bg-[#151619] rounded-2xl shadow-2xl overflow-hidden border border-white/5">
        {/* Header */}
        <div className="p-6 border-bottom border-white/10 flex items-center justify-between bg-gradient-to-r from-[#1a1b1f] to-[#151619]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-emerald-500/20 rounded-lg flex items-center justify-center border border-emerald-500/30">
              <Play className="w-5 h-5 text-emerald-400 fill-emerald-400/20" />
            </div>
            <div>
              <h1 className="text-white font-bold tracking-tight">TRANSFORMER PRO</h1>
              <p className="text-[10px] text-zinc-500 font-mono tracking-widest uppercase">Video Processing Unit v1.0</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className={`w-2 h-2 rounded-full ${isProcessing ? 'bg-amber-500 animate-pulse' : 'bg-emerald-500'}`} />
            <span className="text-[10px] text-zinc-400 font-mono uppercase tracking-tighter">
              {isProcessing ? 'Processing' : 'Ready'}
            </span>
          </div>
        </div>

        <div className="p-6 space-y-6">
          {/* Upload Area */}
          {!file ? (
            <motion.div 
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              onClick={() => fileInputRef.current?.click()}
              className="border-2 border-dashed border-zinc-700 rounded-xl p-10 flex flex-col items-center justify-center gap-4 cursor-pointer hover:border-emerald-500/50 hover:bg-emerald-500/5 transition-all group"
            >
              <div className="w-16 h-16 rounded-full bg-zinc-800 flex items-center justify-center group-hover:scale-110 transition-transform">
                <Upload className="w-8 h-8 text-zinc-500 group-hover:text-emerald-400" />
              </div>
              <div className="text-center">
                <p className="text-zinc-300 font-medium">Drop MP4 file here</p>
                <p className="text-zinc-500 text-xs mt-1">or click to browse</p>
              </div>
              <input 
                type="file" 
                ref={fileInputRef}
                onChange={handleFileChange}
                accept="video/mp4"
                className="hidden" 
              />
            </motion.div>
          ) : (
            <motion.div 
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              className="bg-zinc-800/50 rounded-xl p-4 border border-white/5"
            >
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 bg-zinc-700 rounded-lg flex items-center justify-center">
                    <Play className="w-5 h-5 text-emerald-400" />
                  </div>
                  <div className="overflow-hidden">
                    <p className="text-zinc-200 text-sm font-medium truncate max-w-[180px]">{file.name}</p>
                    <p className="text-zinc-500 text-[10px] font-mono">{(file.size / (1024 * 1024)).toFixed(2)} MB</p>
                  </div>
                </div>
                <button 
                  onClick={reset}
                  className="p-2 hover:bg-zinc-700 rounded-lg text-zinc-400 transition-colors"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
              </div>

              {/* Controls */}
              <div className="space-y-4 pt-4 border-t border-white/5">
                <div className="grid grid-cols-2 gap-3">
                  <ControlToggle 
                    icon={<FlipHorizontal className="w-4 h-4" />}
                    label="Mirror"
                    active={options.mirror}
                    onClick={() => setOptions(prev => ({ ...prev, mirror: !prev.mirror }))}
                  />
                  <ControlToggle 
                    icon={<Maximize className="w-4 h-4" />}
                    label="Zoom/Crop"
                    active={options.zoom}
                    onClick={() => setOptions(prev => ({ ...prev, zoom: !prev.zoom }))}
                  />
                  <ControlToggle 
                    icon={<Wind className="w-4 h-4" />}
                    label="Grain"
                    active={options.noise}
                    onClick={() => setOptions(prev => ({ ...prev, noise: !prev.noise }))}
                  />
                  <div className="bg-zinc-900/50 rounded-lg p-3 border border-white/5 flex flex-col gap-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] text-zinc-500 font-mono uppercase tracking-widest">Speed</span>
                      <span className="text-[10px] text-emerald-400 font-mono">{options.speed}x</span>
                    </div>
                    <input 
                      type="range" 
                      min="0.9" 
                      max="1.1" 
                      step="0.01"
                      value={options.speed}
                      onChange={(e) => setOptions(prev => ({ ...prev, speed: parseFloat(e.target.value) }))}
                      className="w-full h-1 bg-zinc-700 rounded-lg appearance-none cursor-pointer accent-emerald-500"
                    />
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="bg-zinc-900/50 rounded-lg p-3 border border-white/5 space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Sun className="w-3 h-3 text-zinc-500" />
                        <span className="text-[10px] text-zinc-500 font-mono uppercase tracking-widest">Brightness</span>
                      </div>
                      <span className="text-[10px] text-emerald-400 font-mono">{options.brightness}</span>
                    </div>
                    <input 
                      type="range" 
                      min="-0.1" 
                      max="0.1" 
                      step="0.01"
                      value={options.brightness}
                      onChange={(e) => setOptions(prev => ({ ...prev, brightness: parseFloat(e.target.value) }))}
                      className="w-full h-1 bg-zinc-700 rounded-lg appearance-none cursor-pointer accent-emerald-500"
                    />
                  </div>
                  <div className="bg-zinc-900/50 rounded-lg p-3 border border-white/5 space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Settings className="w-3 h-3 text-zinc-500" />
                        <span className="text-[10px] text-zinc-500 font-mono uppercase tracking-widest">Contrast</span>
                      </div>
                      <span className="text-[10px] text-emerald-400 font-mono">{options.contrast}</span>
                    </div>
                    <input 
                      type="range" 
                      min="0.9" 
                      max="1.2" 
                      step="0.01"
                      value={options.contrast}
                      onChange={(e) => setOptions(prev => ({ ...prev, contrast: parseFloat(e.target.value) }))}
                      className="w-full h-1 bg-zinc-700 rounded-lg appearance-none cursor-pointer accent-emerald-500"
                    />
                  </div>
                </div>
              </div>

              {/* Action Button */}
              <div className="mt-6">
                {!downloadUrl ? (
                  <button
                    onClick={handleTransform}
                    disabled={isProcessing}
                    className={`w-full py-4 rounded-xl font-bold text-sm tracking-widest uppercase flex items-center justify-center gap-3 transition-all ${
                      isProcessing 
                      ? 'bg-zinc-800 text-zinc-500 cursor-not-allowed' 
                      : 'bg-emerald-500 hover:bg-emerald-400 text-black shadow-[0_0_20px_rgba(16,185,129,0.3)]'
                    }`}
                  >
                    {isProcessing ? (
                      <>
                        <RefreshCw className="w-5 h-5 animate-spin" />
                        Processing...
                      </>
                    ) : (
                      <>
                        <Zap className="w-5 h-5 fill-black" />
                        Start Transformation
                      </>
                    )}
                  </button>
                ) : (
                  <motion.a
                    initial={{ scale: 0.9, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    href={downloadUrl}
                    download
                    className="w-full py-4 bg-white hover:bg-zinc-200 text-black rounded-xl font-bold text-sm tracking-widest uppercase flex items-center justify-center gap-3 shadow-[0_0_30px_rgba(255,255,255,0.2)] transition-all"
                  >
                    <Download className="w-5 h-5" />
                    Download Result
                  </motion.a>
                )}
              </div>
            </motion.div>
          )}

          {/* Status Messages */}
          <AnimatePresence>
            {error && (
              <motion.div 
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className="bg-red-500/10 border border-red-500/20 rounded-lg p-3 flex items-start gap-3"
              >
                <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                <p className="text-xs text-red-400 leading-relaxed">{error}</p>
              </motion.div>
            )}
            {downloadUrl && (
              <motion.div 
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                className="bg-emerald-500/10 border border-emerald-500/20 rounded-lg p-3 flex items-start gap-3"
              >
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                <p className="text-xs text-emerald-400 leading-relaxed">
                  Transformation complete. Your video has been processed with unique metadata and visual signatures.
                </p>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Footer info */}
        <div className="p-4 bg-black/20 border-t border-white/5">
          <div className="flex items-center justify-between opacity-40">
            <span className="text-[8px] text-zinc-400 font-mono tracking-[0.2em] uppercase">Secure Processing</span>
            <span className="text-[8px] text-zinc-400 font-mono tracking-[0.2em] uppercase">End-to-End Encryption</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function ControlToggle({ icon, label, active, onClick }: { icon: React.ReactNode, label: string, active: boolean, onClick: () => void }) {
  return (
    <button 
      onClick={onClick}
      className={`flex items-center gap-3 p-3 rounded-lg border transition-all text-left ${
        active 
        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400' 
        : 'bg-zinc-900/50 border-white/5 text-zinc-500 hover:border-white/10'
      }`}
    >
      <div className={`${active ? 'text-emerald-400' : 'text-zinc-600'}`}>
        {icon}
      </div>
      <span className="text-[10px] font-mono uppercase tracking-widest">{label}</span>
    </button>
  );
}
