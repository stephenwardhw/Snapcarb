import React, { useEffect, useRef, useState } from 'react';
import { Camera, Loader2, ScanBarcode, Upload, X } from 'lucide-react';

interface BarcodeScannerModalProps {
  open: boolean;
  onClose: () => void;
  onDetected: (barcode: string) => Promise<void> | void;
}

interface NativeBarcodeDetector {
  detect(source: HTMLVideoElement | HTMLImageElement | ImageBitmap): Promise<{ rawValue?: string }[]>;
}

declare global {
  interface Window {
    BarcodeDetector?: new (options?: { formats?: string[] }) => NativeBarcodeDetector;
  }
}

export const BarcodeScannerModal: React.FC<BarcodeScannerModalProps> = ({
  open,
  onClose,
  onDetected,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [manualCode, setManualCode] = useState('');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const detectedLockRef = useRef(false);

  const handleResolvedCode = async (raw: string) => {
    const clean = raw.replace(/\D/g, '');
    if (clean.length < 8 || clean.length > 14 || detectedLockRef.current) return;
    detectedLockRef.current = true;
    setLookingUp(true);
    setCameraError(null);
    try {
      await onDetected(clean);
      onClose();
    } catch (err) {
      detectedLockRef.current = false;
      setCameraError(err instanceof Error ? err.message : 'Barcode lookup failed.');
    } finally {
      setLookingUp(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    detectedLockRef.current = false;
    setCameraError(null);
    setScanning(true);

    let active = true;
    let stream: MediaStream | null = null;
    let rafId: number | null = null;
    let zxingControls: { stop: () => void } | null = null;

    const startScanner = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Camera access is unavailable in this browser. Enter the barcode below or upload a photo.');
        setScanning(false);
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });

        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        const videoEl = videoRef.current;
        if (!videoEl) return;
        videoEl.srcObject = stream;
        await videoEl.play();

        if (typeof window.BarcodeDetector === 'function') {
          const detector = new window.BarcodeDetector({
            formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'],
          });
          const tick = async () => {
            if (!active || detectedLockRef.current || !videoRef.current) return;
            try {
              if (videoRef.current.readyState >= 2) {
                const results = await detector.detect(videoRef.current);
                if (results.length > 0 && results[0].rawValue) {
                  await handleResolvedCode(results[0].rawValue);
                  return;
                }
              }
            } catch {
              // ignore transient frame read errors
            }
            if (active && !detectedLockRef.current) {
              rafId = window.setTimeout(tick, 220);
            }
          };
          rafId = window.setTimeout(tick, 250);
        } else {
          const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] =
            await Promise.all([import('@zxing/browser'), import('@zxing/library')]);
          if (!active) return;
          const hints = new Map();
          hints.set(DecodeHintType.POSSIBLE_FORMATS, [
            BarcodeFormat.EAN_13,
            BarcodeFormat.EAN_8,
            BarcodeFormat.UPC_A,
            BarcodeFormat.UPC_E,
            BarcodeFormat.CODE_128,
          ]);
          const reader = new BrowserMultiFormatReader(hints);
          zxingControls = await reader.decodeFromVideoElement(videoEl, (result) => {
            if (!active || detectedLockRef.current) return;
            if (result) {
              void handleResolvedCode(result.getText());
            }
          });
        }
      } catch {
        if (active) {
          setCameraError('Unable to access camera. Check camera permissions or enter the barcode digits manually below.');
          setScanning(false);
        }
      }
    };

    void startScanner();

    return () => {
      active = false;
      if (rafId !== null) window.clearTimeout(rafId);
      zxingControls?.stop();
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
      setScanning(false);
    };
  }, [open]);

  const handlePhotoScan = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setCameraError(null);
    setLookingUp(true);
    const objectUrl = URL.createObjectURL(file);
    try {
      const { BrowserMultiFormatReader } = await import('@zxing/browser');
      const reader = new BrowserMultiFormatReader();
      const result = await reader.decodeFromImageUrl(objectUrl);
      if (result?.getText()) {
        await handleResolvedCode(result.getText());
      } else {
        setCameraError('Could not read a barcode in that photo. Try a closer, well-lit shot.');
      }
    } catch {
      setCameraError('No barcode detected in that image. Try framing the barcode clearly or type the numbers below.');
    } finally {
      URL.revokeObjectURL(objectUrl);
      setLookingUp(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Scan ingredient barcode"
    >
      <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border border-[#E2EBE4] p-5 space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-[#EDF5EF]">
          <div className="flex items-center gap-2">
            <ScanBarcode className="w-5 h-5 text-[#15803D]" />
            <h3 className="font-display text-lg font-bold text-[#132A20]">
              Scan Product Barcode
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[#527062] hover:bg-[#F6FAF7] cursor-pointer"
            aria-label="Close barcode scanner"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="relative rounded-2xl overflow-hidden bg-[#132A20] aspect-[4/3] flex items-center justify-center">
          <video
            ref={videoRef}
            playsInline
            muted
            className="w-full h-full object-cover"
          />
          {scanning && !cameraError && (
            <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
              <div className="w-64 h-28 rounded-xl border-2 border-[#86EFAC] bg-black/10" />
            </div>
          )}
          {lookingUp && (
            <div className="absolute inset-0 bg-black/50 flex flex-col items-center justify-center gap-2 text-white text-xs font-semibold">
              <Loader2 className="w-6 h-6 animate-spin" />
              <span>Looking up product nutrition...</span>
            </div>
          )}
          {!scanning && cameraError && (
            <div className="absolute inset-0 bg-[#132A20]/90 p-5 flex flex-col items-center justify-center text-center text-white/90 gap-2">
              <Camera className="w-8 h-8 text-[#86EFAC]" />
              <p className="text-xs leading-relaxed">{cameraError}</p>
            </div>
          )}
        </div>

        {cameraError && scanning && (
          <p role="alert" className="text-xs font-medium text-[#DC2626]">
            {cameraError}
          </p>
        )}

        <div className="flex items-center justify-between gap-2">
          <label className="min-h-[42px] px-3.5 rounded-xl border border-[#D4E2D7] bg-[#F6FAF7] hover:bg-[#EDF5EF] text-xs font-semibold text-[#132A20] inline-flex items-center gap-2 cursor-pointer">
            <Upload className="w-4 h-4 text-[#15803D]" />
            <span>Upload Barcode Photo</span>
            <input
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handlePhotoScan}
              className="hidden"
            />
          </label>
          <span className="text-[11px] text-[#527062]">UPC / EAN-13</span>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleResolvedCode(manualCode);
          }}
          className="flex items-center gap-2 pt-2 border-t border-[#EDF5EF]"
        >
          <input
            type="text"
            inputMode="numeric"
            placeholder="Or enter barcode digits (e.g. 041196910759)"
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value)}
            className="flex-1 min-w-0 min-h-[42px] px-3 rounded-xl border border-[#D4E2D7] font-mono text-sm"
          />
          <button
            type="submit"
            disabled={lookingUp || manualCode.replace(/\D/g, '').length < 8}
            className="min-h-[42px] px-4 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-semibold cursor-pointer disabled:opacity-55 whitespace-nowrap"
          >
            Look Up
          </button>
        </form>
      </div>
    </div>
  );
};
