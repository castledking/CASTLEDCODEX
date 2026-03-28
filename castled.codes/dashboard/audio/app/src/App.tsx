import React, { useState, useRef } from "react";
import { Upload, Video, Music, CheckCircle2, AlertCircle, Loader2, Download, RefreshCw } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";

export default function App() {
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [trimMode, setTrimMode] = useState<"start" | "end">("start");
  const [isProcessing, setIsProcessing] = useState(false);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const videoInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);

  const handleProcess = async () => {
    if (!videoFile || !audioFile) return;

    // The platform (nginx/Cloud Run) typically has a limit around 32MB.
    const PLATFORM_LIMIT = 32 * 1024 * 1024;
    const MAX_ALLOWED = 100 * 1024 * 1024;

    if (videoFile.size > MAX_ALLOWED || audioFile.size > MAX_ALLOWED) {
      setError("File size exceeds 100MB limit.");
      return;
    }

    setIsProcessing(true);
    setError(null);
    setResultUrl(null);

    const formData = new FormData();
    formData.append("trimMode", trimMode);
    formData.append("video", videoFile);
    formData.append("audio", audioFile);

    try {
      const response = await fetch("/api/process", {
        method: "POST",
        body: formData,
      });

      if (!response.ok) {
        const contentType = response.headers.get("content-type");
        if (contentType && contentType.includes("application/json")) {
          const data = await response.json();
          throw new Error(data.error || "Processing failed");
        } else {
          const text = await response.text();
          throw new Error(`Server error (${response.status}): ${text.slice(0, 100)}${text.length > 100 ? '...' : ''}`);
        }
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      setResultUrl(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "An unknown error occurred");
    } finally {
      setIsProcessing(false);
    }
  };

  const reset = () => {
    setVideoFile(null);
    setAudioFile(null);
    setResultUrl(null);
    setError(null);
  };

  return (
    <div className="min-h-screen bg-transparent flex items-center justify-center p-4 font-sans">
      <motion.div 
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-md bg-[#151619] rounded-2xl shadow-2xl overflow-hidden border border-[#2A2B2F]"
      >
        {/* Header */}
        <div className="p-6 border-b border-[#2A2B2F] bg-[#1A1B1E]">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-white font-bold text-xl tracking-tight">CINEMATIC</h1>
              <p className="text-[#8E9299] text-[10px] font-mono uppercase tracking-[2px]">Audio Replacer v1.0</p>
            </div>
            <div className={`w-3 h-3 rounded-full ${isProcessing ? 'bg-orange-500 animate-pulse shadow-[0_0_10px_rgba(249,115,22,0.5)]' : 'bg-emerald-500 shadow-[0_0_10px_rgba(16,185,129,0.5)]'}`} />
          </div>
        </div>

        {/* Main Content */}
        <div className="p-6 space-y-6">
          {!resultUrl ? (
            <>
              {/* Video Upload */}
              <div className="space-y-2">
                <label className="text-[#8E9299] text-[10px] font-mono uppercase tracking-wider block">Video Source (.mp4)</label>
                <div 
                  onClick={() => videoInputRef.current?.click()}
                  className={`relative h-24 rounded-xl border-2 border-dashed flex flex-col items-center justify-center cursor-pointer transition-all duration-200 ${
                    videoFile ? 'border-emerald-500/50 bg-emerald-500/5' : 'border-[#2A2B2F] hover:border-[#4A4B4F] bg-[#1A1B1E]'
                  }`}
                >
                  <input 
                    type="file" 
                    ref={videoInputRef} 
                    className="hidden" 
                    accept="video/mp4" 
                    onChange={(e) => setVideoFile(e.target.files?.[0] || null)}
                  />
                  {videoFile ? (
                    <>
                      <Video className="text-emerald-500 mb-1" size={24} />
                      <span className="text-emerald-500 text-xs font-medium truncate max-w-[80%]">{videoFile.name}</span>
                      <span className="text-emerald-500/60 text-[9px] font-mono">{(videoFile.size / 1024 / 1024).toFixed(1)} MB</span>
                    </>
                  ) : (
                    <>
                      <Upload className="text-[#4A4B4F] mb-1" size={24} />
                      <span className="text-[#4A4B4F] text-xs">Select Video</span>
                    </>
                  )}
                </div>
              </div>

              {/* Audio Upload */}
              <div className="space-y-2">
                <label className="text-[#8E9299] text-[10px] font-mono uppercase tracking-wider block">Audio Overlay (.mp3)</label>
                <div 
                  onClick={() => audioInputRef.current?.click()}
                  className={`relative h-24 rounded-xl border-2 border-dashed flex flex-col items-center justify-center cursor-pointer transition-all duration-200 ${
                    audioFile ? 'border-emerald-500/50 bg-emerald-500/5' : 'border-[#2A2B2F] hover:border-[#4A4B4F] bg-[#1A1B1E]'
                  }`}
                >
                  <input 
                    type="file" 
                    ref={audioInputRef} 
                    className="hidden" 
                    accept="audio/mpeg" 
                    onChange={(e) => setAudioFile(e.target.files?.[0] || null)}
                  />
                  {audioFile ? (
                    <>
                      <Music className="text-emerald-500 mb-1" size={24} />
                      <span className="text-emerald-500 text-xs font-medium truncate max-w-[80%]">{audioFile.name}</span>
                      <span className="text-emerald-500/60 text-[9px] font-mono">{(audioFile.size / 1024 / 1024).toFixed(1)} MB</span>
                    </>
                  ) : (
                    <>
                      <Upload className="text-[#4A4B4F] mb-1" size={24} />
                      <span className="text-[#4A4B4F] text-xs">Select Audio</span>
                    </>
                  )}
                </div>
              </div>

              {/* Warning for large files */}
              {((videoFile?.size || 0) > 30 * 1024 * 1024 || (audioFile?.size || 0) > 30 * 1024 * 1024) && (
                <div className="p-3 rounded-lg bg-orange-500/10 border border-orange-500/20 flex items-start gap-3">
                  <AlertCircle className="text-orange-500 shrink-0" size={16} />
                  <p className="text-orange-200 text-[10px] leading-relaxed">
                    <span className="font-bold uppercase">Infrastructure Limit:</span> One of your files is near or over 32MB. The platform's reverse proxy may reject uploads larger than this with a 413 error. If processing fails, please try a smaller file.
                  </p>
                </div>
              )}

              {/* Trim Mode Toggle */}
              <div className="space-y-2">
                <label className="text-[#8E9299] text-[10px] font-mono uppercase tracking-wider block">Sequence Alignment</label>
                <div className="flex bg-[#1A1B1E] rounded-xl p-1 border border-[#2A2B2F]">
                  <button
                    onClick={() => setTrimMode("start")}
                    className={`flex-1 py-2 rounded-lg text-[10px] font-mono uppercase tracking-wider transition-all duration-200 ${
                      trimMode === "start" ? "bg-white text-black font-bold" : "text-[#4A4B4F] hover:text-[#8E9299]"
                    }`}
                  >
                    Start of Video
                  </button>
                  <button
                    onClick={() => setTrimMode("end")}
                    className={`flex-1 py-2 rounded-lg text-[10px] font-mono uppercase tracking-wider transition-all duration-200 ${
                      trimMode === "end" ? "bg-white text-black font-bold" : "text-[#4A4B4F] hover:text-[#8E9299]"
                    }`}
                  >
                    End of Video
                  </button>
                </div>
              </div>

              {/* Error Display */}
              <AnimatePresence>
                {error && (
                  <motion.div 
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    className="bg-red-500/10 border border-red-500/20 rounded-lg p-3 flex items-start space-x-2"
                  >
                    <AlertCircle className="text-red-500 shrink-0" size={16} />
                    <p className="text-red-500 text-xs leading-tight">{error}</p>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Action Button */}
              <button
                disabled={!videoFile || !audioFile || isProcessing}
                onClick={handleProcess}
                className={`w-full py-4 rounded-xl font-bold text-sm uppercase tracking-widest transition-all duration-300 flex items-center justify-center space-x-2 ${
                  !videoFile || !audioFile || isProcessing
                    ? 'bg-[#1A1B1E] text-[#4A4B4F] cursor-not-allowed'
                    : 'bg-white text-black hover:bg-[#E6E6E6] active:scale-[0.98]'
                }`}
              >
                {isProcessing ? (
                  <>
                    <Loader2 className="animate-spin" size={18} />
                    <span>Processing...</span>
                  </>
                ) : (
                  <>
                    <span>Render Sequence</span>
                  </>
                )}
              </button>
            </>
          ) : (
            /* Success State */
            <motion.div 
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              className="text-center space-y-6 py-4"
            >
              <div className="flex flex-col items-center">
                <div className="w-16 h-16 bg-emerald-500/10 rounded-full flex items-center justify-center mb-4">
                  <CheckCircle2 className="text-emerald-500" size={32} />
                </div>
                <h2 className="text-white font-bold text-lg">Sequence Rendered</h2>
                <p className="text-[#8E9299] text-xs mt-1">Video successfully merged with audio and faded.</p>
              </div>

              <div className="space-y-3">
                <a
                  href={resultUrl}
                  download="processed-video.mp4"
                  className="w-full py-4 bg-emerald-500 text-white rounded-xl font-bold text-sm uppercase tracking-widest flex items-center justify-center space-x-2 hover:bg-emerald-600 transition-colors"
                >
                  <Download size={18} />
                  <span>Download MP4</span>
                </a>
                
                <button
                  onClick={reset}
                  className="w-full py-4 bg-[#1A1B1E] text-[#8E9299] rounded-xl font-bold text-sm uppercase tracking-widest flex items-center justify-center space-x-2 hover:text-white transition-colors"
                >
                  <RefreshCw size={18} />
                  <span>New Project</span>
                </button>
              </div>
            </motion.div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 bg-[#0D0E10] border-t border-[#2A2B2F] flex justify-between items-center">
          <div className="flex space-x-4">
            <div className="space-y-1">
              <div className="text-[#4A4B4F] text-[8px] font-mono uppercase">Status</div>
              <div className="text-[#8E9299] text-[9px] font-mono uppercase">{isProcessing ? 'Encoding' : 'Standby'}</div>
            </div>
            <div className="space-y-1">
              <div className="text-[#4A4B4F] text-[8px] font-mono uppercase">Buffer</div>
              <div className="text-[#8E9299] text-[9px] font-mono uppercase">Ready</div>
            </div>
          </div>
          <div className="text-[#4A4B4F] text-[8px] font-mono uppercase">© 2024 Cinematic Systems</div>
        </div>
      </motion.div>
    </div>
  );
}
