/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Upload, Download, Type, Palette, Layout, RefreshCw, Image as ImageIcon, Trash2 } from 'lucide-react';

type LayoutType = 'logo-left' | 'logo-right';

interface BannerConfig {
  text: string;
  fontSize: number;
  textColor: string;
  backgroundColor: string;
  transparentBackground: boolean;
  fontFamily: string;
  padding: number;
  layout: LayoutType;
  bannerWidth: number;
  bannerHeight: number;
  logoScale: number;
}

const FONTS = [
  'Inter',
  'system-ui',
  'Georgia',
  'Courier New',
  'Impact',
  'Arial Black'
];

export default function App() {
  const [logo, setLogo] = useState<string | null>(null);
  const [config, setConfig] = useState<BannerConfig>({
    text: 'Your Brand Name',
    fontSize: 60,
    textColor: '#ffffff',
    backgroundColor: '#0f172a',
    transparentBackground: false,
    fontFamily: 'Inter',
    padding: 40,
    layout: 'logo-left',
    bannerWidth: 1200,
    bannerHeight: 400,
    logoScale: 0.8,
  });

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const drawBanner = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Clear and set background
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!config.transparentBackground) {
      ctx.fillStyle = config.backgroundColor;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    const renderContent = (logoImg?: HTMLImageElement) => {
      const padding = config.padding;
      const availableWidth = canvas.width - padding * 2;
      const availableHeight = canvas.height - padding * 2;

      let logoWidth = 0;
      let logoHeight = 0;
      let logoX = 0;
      let logoY = 0;

      if (logoImg) {
        const aspectRatio = logoImg.width / logoImg.height;
        logoHeight = availableHeight * config.logoScale;
        logoWidth = logoHeight * aspectRatio;

        if (logoWidth > availableWidth * 0.4) {
          logoWidth = availableWidth * 0.4;
          logoHeight = logoWidth / aspectRatio;
        }

        logoY = (canvas.height - logoHeight) / 2;
      }

      // Text setup
      ctx.font = `bold ${config.fontSize}px ${config.fontFamily}`;
      ctx.fillStyle = config.textColor;
      ctx.textBaseline = 'middle';
      
      const textMetrics = ctx.measureText(config.text);
      const textWidth = textMetrics.width;

      if (config.layout === 'logo-left') {
        logoX = padding;
        const textX = logoImg ? logoX + logoWidth + padding : (canvas.width - textWidth) / 2;
        ctx.fillText(config.text, textX, canvas.height / 2);
        if (logoImg) {
          ctx.drawImage(logoImg, logoX, logoY, logoWidth, logoHeight);
        }
      } else {
        const textX = padding;
        logoX = canvas.width - padding - logoWidth;
        ctx.fillText(config.text, textX, canvas.height / 2);
        if (logoImg) {
          ctx.drawImage(logoImg, logoX, logoY, logoWidth, logoHeight);
        }
      }
    };

    if (logo) {
      const img = new Image();
      img.onload = () => renderContent(img);
      img.src = logo;
    } else {
      renderContent();
    }
  }, [logo, config]);

  useEffect(() => {
    drawBanner();
  }, [drawBanner]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (event) => {
        setLogo(event.target?.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const downloadBanner = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const link = document.createElement('a');
    link.download = 'brand-banner.png';
    link.href = canvas.toDataURL('image/png');
    link.click();
  };

  const resetConfig = () => {
    setConfig({
      text: 'Your Brand Name',
      fontSize: 60,
      textColor: '#ffffff',
      backgroundColor: '#0f172a',
      transparentBackground: false,
      fontFamily: 'Inter',
      padding: 40,
      layout: 'logo-left',
      bannerWidth: 1200,
      bannerHeight: 400,
      logoScale: 0.8,
    });
    setLogo(null);
  };

  return (
    <div className="min-h-screen bg-[#f8fafc] text-slate-900 font-sans selection:bg-indigo-100">
      {/* Header */}
      <header className="border-b border-slate-200 bg-white/80 backdrop-blur-md sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 bg-indigo-600 rounded-lg flex items-center justify-center">
              <ImageIcon className="text-white w-5 h-5" />
            </div>
            <h1 className="text-xl font-bold tracking-tight text-slate-800">Banner Craft</h1>
          </div>
          <div className="flex items-center gap-3">
            <button 
              onClick={resetConfig}
              className="p-2 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-full transition-colors"
              title="Reset All"
            >
              <RefreshCw size={20} />
            </button>
            <button 
              onClick={downloadBanner}
              className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-full font-medium transition-all shadow-sm hover:shadow-md active:scale-95"
            >
              <Download size={18} />
              <span>Export PNG</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-8 grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Sidebar Controls */}
        <aside className="lg:col-span-4 space-y-6">
          {/* Logo Upload Section */}
          <section className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400 mb-4 flex items-center gap-2">
              <ImageIcon size={16} /> Logo
            </h2>
            <div 
              onClick={() => fileInputRef.current?.click()}
              className={`relative group cursor-pointer border-2 border-dashed rounded-xl transition-all flex flex-col items-center justify-center p-8 ${
                logo ? 'border-indigo-200 bg-indigo-50/30' : 'border-slate-200 hover:border-indigo-400 hover:bg-slate-50'
              }`}
            >
              <input 
                type="file" 
                ref={fileInputRef} 
                className="hidden" 
                accept="image/*" 
                onChange={handleFileUpload} 
              />
              {logo ? (
                <div className="relative w-full aspect-video flex items-center justify-center">
                  <img src={logo} alt="Logo preview" className="max-h-full max-w-full object-contain" />
                  <button 
                    onClick={(e) => { e.stopPropagation(); setLogo(null); }}
                    className="absolute -top-2 -right-2 bg-white shadow-md p-1.5 rounded-full text-slate-400 hover:text-red-500 transition-colors"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ) : (
                <>
                  <Upload className="text-slate-300 group-hover:text-indigo-500 mb-2 transition-colors" size={32} />
                  <p className="text-sm font-medium text-slate-500">Upload Logo</p>
                  <p className="text-xs text-slate-400 mt-1">PNG, SVG, or JPG</p>
                </>
              )}
            </div>
          </section>

          {/* Text Section */}
          <section className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 space-y-4">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400 mb-2 flex items-center gap-2">
              <Type size={16} /> Typography
            </h2>
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-500">Banner Text</label>
              <input 
                type="text" 
                value={config.text}
                onChange={(e) => setConfig({ ...config, text: e.target.value })}
                className="w-full px-4 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none transition-all"
                placeholder="Enter text..."
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-500">Font Size</label>
                <input 
                  type="number" 
                  value={config.fontSize}
                  onChange={(e) => setConfig({ ...config, fontSize: parseInt(e.target.value) || 0 })}
                  className="w-full px-4 py-2 bg-slate-50 border border-slate-200 rounded-lg outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-500">Font Family</label>
                <select 
                  value={config.fontFamily}
                  onChange={(e) => setConfig({ ...config, fontFamily: e.target.value })}
                  className="w-full px-4 py-2 bg-slate-50 border border-slate-200 rounded-lg outline-none cursor-pointer"
                >
                  {FONTS.map(f => <option key={f} value={f}>{f}</option>)}
                </select>
              </div>
            </div>
          </section>

          {/* Style Section */}
          <section className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 space-y-4">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400 mb-2 flex items-center gap-2">
              <Palette size={16} /> Appearance
            </h2>
            
            <div className="flex items-center justify-between p-3 bg-slate-50 rounded-xl border border-slate-100">
              <div className="flex flex-col">
                <span className="text-xs font-semibold text-slate-700">Transparent Background</span>
                <span className="text-[10px] text-slate-400">Remove solid color fill</span>
              </div>
              <button 
                onClick={() => setConfig({ ...config, transparentBackground: !config.transparentBackground })}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${
                  config.transparentBackground ? 'bg-indigo-600' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    config.transparentBackground ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-500">Text Color</label>
                <div className="flex items-center gap-2">
                  <input 
                    type="color" 
                    value={config.textColor}
                    onChange={(e) => setConfig({ ...config, textColor: e.target.value })}
                    className="w-10 h-10 rounded-lg border-none cursor-pointer overflow-hidden"
                  />
                  <span className="text-xs font-mono text-slate-400 uppercase">{config.textColor}</span>
                </div>
              </div>
              <div className={`space-y-1 transition-opacity ${config.transparentBackground ? 'opacity-30 pointer-events-none' : 'opacity-100'}`}>
                <label className="text-xs font-medium text-slate-500">Background</label>
                <div className="flex items-center gap-2">
                  <input 
                    type="color" 
                    value={config.backgroundColor}
                    onChange={(e) => setConfig({ ...config, backgroundColor: e.target.value })}
                    className="w-10 h-10 rounded-lg border-none cursor-pointer overflow-hidden"
                  />
                  <span className="text-xs font-mono text-slate-400 uppercase">{config.backgroundColor}</span>
                </div>
              </div>
            </div>
          </section>

          {/* Layout Section */}
          <section className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 space-y-4">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400 mb-2 flex items-center gap-2">
              <Layout size={16} /> Layout
            </h2>
            <div className="flex gap-2">
              <button 
                onClick={() => setConfig({ ...config, layout: 'logo-left' })}
                className={`flex-1 py-2 rounded-lg text-xs font-semibold transition-all ${
                  config.layout === 'logo-left' ? 'bg-indigo-600 text-white shadow-md' : 'bg-slate-50 text-slate-500 hover:bg-slate-100'
                }`}
              >
                Logo Left
              </button>
              <button 
                onClick={() => setConfig({ ...config, layout: 'logo-right' })}
                className={`flex-1 py-2 rounded-lg text-xs font-semibold transition-all ${
                  config.layout === 'logo-right' ? 'bg-indigo-600 text-white shadow-md' : 'bg-slate-50 text-slate-500 hover:bg-slate-100'
                }`}
              >
                Logo Right
              </button>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-500 flex justify-between">
                <span>Logo Scale</span>
                <span>{Math.round(config.logoScale * 100)}%</span>
              </label>
              <input 
                type="range" 
                min="0.1" 
                max="1.5" 
                step="0.05"
                value={config.logoScale}
                onChange={(e) => setConfig({ ...config, logoScale: parseFloat(e.target.value) })}
                className="w-full h-1.5 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-indigo-600"
              />
            </div>
          </section>
        </aside>

        {/* Preview Area */}
        <div className="lg:col-span-8 flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">Live Preview</h2>
            <span className="text-xs text-slate-400 font-mono">{config.bannerWidth} × {config.bannerHeight}px</span>
          </div>
          
          <div className={`bg-slate-200 rounded-2xl p-8 flex items-center justify-center overflow-hidden min-h-[400px] border border-slate-300 shadow-inner relative group ${config.transparentBackground ? 'bg-[url("https://www.transparenttextures.com/patterns/carbon-fibre.png")]' : ''}`}>
            <div className="max-w-full max-h-full shadow-2xl rounded-sm overflow-hidden transition-transform duration-500 group-hover:scale-[1.02]">
              <canvas 
                ref={canvasRef} 
                width={config.bannerWidth} 
                height={config.bannerHeight}
                className={`max-w-full h-auto block ${config.transparentBackground ? 'bg-transparent' : 'bg-white'}`}
              />
            </div>
            
            <div className="absolute bottom-4 right-4 text-[10px] text-slate-400 bg-white/80 px-2 py-1 rounded backdrop-blur-sm">
              Canvas Preview
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-white p-4 rounded-xl border border-slate-200">
              <p className="text-[10px] font-bold text-slate-400 uppercase mb-1">Dimensions</p>
              <div className="flex gap-2">
                <input 
                  type="number" 
                  value={config.bannerWidth}
                  onChange={(e) => setConfig({ ...config, bannerWidth: parseInt(e.target.value) || 0 })}
                  className="w-full text-sm bg-transparent border-b border-slate-200 focus:border-indigo-500 outline-none"
                />
                <span className="text-slate-300">×</span>
                <input 
                  type="number" 
                  value={config.bannerHeight}
                  onChange={(e) => setConfig({ ...config, bannerHeight: parseInt(e.target.value) || 0 })}
                  className="w-full text-sm bg-transparent border-b border-slate-200 focus:border-indigo-500 outline-none"
                />
              </div>
            </div>
            <div className="bg-white p-4 rounded-xl border border-slate-200">
              <p className="text-[10px] font-bold text-slate-400 uppercase mb-1">Padding</p>
              <input 
                type="number" 
                value={config.padding}
                onChange={(e) => setConfig({ ...config, padding: parseInt(e.target.value) || 0 })}
                className="w-full text-sm bg-transparent border-b border-slate-200 focus:border-indigo-500 outline-none"
              />
            </div>
            <div className="bg-white p-4 rounded-xl border border-slate-200 flex items-center justify-center">
               <p className="text-xs text-slate-500 text-center italic">Tip: Use a transparent logo and tune padding and scale for a cleaner banner.</p>
            </div>
          </div>
        </div>
      </main>

      <footer className="max-w-7xl mx-auto px-4 py-12 border-t border-slate-200 mt-12">
        <div className="flex flex-col md:flex-row justify-between items-center gap-4">
          <p className="text-sm text-slate-400">© 2026 Banner Craft. All rights reserved.</p>
          <div className="flex gap-6">
            <a href="#" className="text-sm text-slate-400 hover:text-indigo-600 transition-colors">Privacy</a>
            <a href="#" className="text-sm text-slate-400 hover:text-indigo-600 transition-colors">Terms</a>
            <a href="#" className="text-sm text-slate-400 hover:text-indigo-600 transition-colors">Support</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
