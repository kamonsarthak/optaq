import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { DeviceInfo, PairCode } from '../../shared/types';
import { IconButton, Tick } from '../ui/parts';
import { api } from './api';

/** A live QR code. Replaces itself before it expires. */
export function PairPanel() {
  const [code, setCode] = useState<PairCode>();
  const [address, setAddress] = useState<string>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stale = false;
    const load = () =>
      api.pairCode(address).then(
        (next) => {
          if (stale) return;
          setCode(next);
          setError(undefined);
          timer = setTimeout(load, Math.max(5000, next.expiresAt - Date.now() - 15_000));
        },
        (err: Error) => {
          if (stale) return;
          setError(err.message);
          timer = setTimeout(load, 3000);
        },
      );
    void load();
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [address]);

  if (code && !code.addresses.length)
    return <p className="py-10 text-center text-soft">Connect this laptop to Wi-Fi, then reload this page.</p>;

  return (
    <div className="flex flex-col items-center text-center">
      {/* Always dark on white: inverted codes confuse some cameras. */}
      <div className="rounded-2xl border border-line bg-white p-5">
        <div
          data-testid="qr"
          data-url={code?.url}
          className="size-52 [&>svg]:size-full"
          dangerouslySetInnerHTML={code ? { __html: code.svg } : undefined}
        />
      </div>
      {error ? (
        <p className="mt-5 text-sm text-coral-ink">{error}</p>
      ) : (
        <p className="mt-5 max-w-xs text-[15px] text-pretty text-soft">
          Open your phone camera and point it here. Both devices need to be on the same Wi-Fi.
        </p>
      )}
      {code && code.addresses.length > 1 && (
        <label className="mt-4 flex items-center gap-2 text-sm text-soft">
          Network address
          <select
            value={address ?? code.addresses[0]}
            onChange={(e) => setAddress(e.target.value)}
            className="rounded-lg border border-line bg-card px-2 py-1 text-ink"
          >
            {code.addresses.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
        </label>
      )}
      <details className="mt-4 w-full max-w-xs text-sm text-soft">
        <summary className="cursor-pointer font-medium hover:text-ink">Phone can't connect?</summary>
        <ul className="mt-2 list-disc space-y-1.5 pl-5 text-left leading-relaxed">
          <li>Turn off mobile data and any VPN on the phone, then try again.</li>
          <li>Allow Node.js through this laptop's firewall. Include public networks if your Wi-Fi is marked as public.</li>
          <li>Guest and office Wi-Fi often stops devices from seeing each other. A phone hotspot works.</li>
        </ul>
      </details>
    </div>
  );
}

export function PairDialog({ devices, onClose }: { devices: DeviceInfo[]; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [before] = useState(() => new Set(devices.map((d) => d.id)));
  const added = devices.find((d) => !before.has(d.id))?.name;

  useEffect(() => ref.current?.showModal(), []);
  useEffect(() => {
    if (!added) return;
    const t = setTimeout(() => ref.current?.close(), 1800);
    return () => clearTimeout(t);
  }, [added]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && ref.current.close()}
      aria-labelledby="pair-title"
      className="card pop m-auto w-[min(26rem,calc(100vw-2rem))] p-0 text-ink backdrop:bg-black/40"
    >
      <div className="p-6">
        <div className="mb-5 flex items-center justify-between">
          <h2 id="pair-title" className="text-xl font-bold tracking-tight">
            Pair new device
          </h2>
          <IconButton label="Close" onClick={() => ref.current?.close()}>
            <X size={18} />
          </IconButton>
        </div>
        {added ? (
          <div className="flex flex-col items-center gap-4 py-16">
            <Tick size={64} />
            <p className="text-lg font-semibold">{added} is paired</p>
          </div>
        ) : (
          <PairPanel />
        )}
      </div>
    </dialog>
  );
}
