import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import {
  X,
  Terminal,
  RefreshCw,
  Maximize2,
  Minimize2,
  Shield,
  Eraser,
} from 'lucide-react';
import { Device } from '../types';
import { getStoredToken } from '../api/client';

interface DeviceTerminalModalProps {
  device: Device | null;
  companyName?: string;
  onClose: () => void;
}

type ConnStatus = 'connecting' | 'connected' | 'disconnected' | 'error';

export const DeviceTerminalModal: React.FC<DeviceTerminalModalProps> = ({
  device,
  companyName,
  onClose,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  const [status, setStatus] = useState<ConnStatus>('connecting');
  const [statusMessage, setStatusMessage] = useState('Iniciando sessão...');
  const [fullscreen, setFullscreen] = useState(false);
  const [reconnectSeq, setReconnectSeq] = useState(0);

  const protocolLabel = device?.accessProtocol === 'telnet' ? 'Telnet' : 'SSH';
  const showEnableBtn = Boolean(
    device &&
      (device.accessProtocol === 'telnet' ||
        /zte|cisco/i.test(device.brand || ''))
  );

  const sendJson = useCallback((obj: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(obj));
    }
  }, []);

  useEffect(() => {
    if (!device || !containerRef.current) return;

    const term = new XTerm({
      cursorBlink: true,
      fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
      fontSize: 13,
      lineHeight: 1.25,
      scrollback: 3000,
      theme: {
        background: '#0b1018',
        foreground: '#e2e8f0',
        cursor: '#38bdf8',
        selectionBackground: 'rgba(56, 189, 248, 0.28)',
        black: '#0f172a',
        red: '#f87171',
        green: '#4ade80',
        yellow: '#facc15',
        blue: '#60a5fa',
        magenta: '#c084fc',
        cyan: '#22d3ee',
        white: '#f1f5f9',
        brightBlack: '#64748b',
        brightRed: '#fca5a5',
        brightGreen: '#86efac',
        brightYellow: '#fde047',
        brightBlue: '#93c5fd',
        brightMagenta: '#d8b4fe',
        brightCyan: '#67e8f9',
        brightWhite: '#ffffff',
      },
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(containerRef.current);

    termRef.current = term;
    fitRef.current = fitAddon;

    let authSent = false;

    // Fit once layout settles
    const fitNow = (sendResize = true) => {
      try {
        fitAddon.fit();
        if (sendResize && authSent && wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({
              type: 'resize',
              cols: term.cols,
              rows: term.rows,
            })
          );
        }
      } catch {
        // ignore if hidden
      }
    };

    const initFitTimer = window.setTimeout(() => {
      fitNow();
      term.focus();
    }, 40);

    setStatus('connecting');
    setStatusMessage(
      `Conectando via ${protocolLabel} em ${device.ipAddress}:${device.sshPort}...`
    );
    term.writeln(
      `\x1b[90m[NetSolutions] Abrindo sessão ${protocolLabel} em ${device.name} (${device.ipAddress}:${device.sshPort})...\x1b[0m`
    );

    const token = getStoredToken();
    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${wsProto}//${window.location.host}/ws/terminal`;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      fitNow(false);
      ws.send(
        JSON.stringify({
          type: 'auth',
          token: token || '',
          deviceId: device.id,
          cols: term.cols || 120,
          rows: term.rows || 34,
        })
      );
      authSent = true;
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as {
          type: string;
          data?: string;
          status?: ConnStatus;
          message?: string;
        };
        if (msg.type === 'data' && typeof msg.data === 'string') {
          term.write(msg.data);
        } else if (msg.type === 'status' && msg.status) {
          setStatus(msg.status);
          if (msg.message) setStatusMessage(msg.message);
          if (msg.status === 'connected') {
            term.focus();
          } else if (msg.status === 'disconnected' && msg.message) {
            term.writeln(`\r\n\x1b[33m[NetSolutions] ${msg.message}\x1b[0m`);
          }
        } else if (msg.type === 'error') {
          setStatus('error');
          const errText = msg.message || 'Erro na conexão com o equipamento.';
          setStatusMessage(errText);
          term.writeln(`\r\n\x1b[31m[Erro] ${errText}\x1b[0m`);
        }
      } catch {
        // ignore malformed frames
      }
    };

    ws.onerror = () => {
      setStatus('error');
      setStatusMessage('Falha na conexão WebSocket com o servidor.');
    };

    ws.onclose = () => {
      setStatus((prev) => (prev === 'error' ? 'error' : 'disconnected'));
    };

    const inputDisposable = term.onData((data) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'input', data }));
      }
    });

    const resizeObserver = new ResizeObserver(() => {
      fitNow();
    });
    resizeObserver.observe(containerRef.current);

    return () => {
      window.clearTimeout(initFitTimer);
      resizeObserver.disconnect();
      inputDisposable.dispose();
      try {
        ws.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [device, protocolLabel, reconnectSeq]);

  // Refit terminal cleanly when toggling fullscreen
  useEffect(() => {
    if (!device) return;
    const t = window.setTimeout(() => {
      try {
        fitRef.current?.fit();
        const term = termRef.current;
        if (term) {
          sendJson({ type: 'resize', cols: term.cols, rows: term.rows });
          term.focus();
        }
      } catch {
        // ignore
      }
    }, 60);
    return () => window.clearTimeout(t);
  }, [fullscreen, device, sendJson]);

  if (!device) return null;

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs ${
        fullscreen ? 'p-0' : 'p-3 sm:p-5'
      }`}
    >
      <div
        className={`flex flex-col overflow-hidden border border-slate-800 bg-slate-900 shadow-2xl transition-all ${
          fullscreen
            ? 'h-screen w-screen rounded-none'
            : 'h-[82vh] w-full max-w-5xl rounded-2xl'
        }`}
      >
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-5 py-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-indigo-500/30 bg-indigo-500/10 text-indigo-400">
              <Terminal className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-white truncate">
                  {device.name}
                </h2>
                <span className="rounded-md border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-slate-300">
                  {protocolLabel}
                </span>
                <span className="font-mono text-xs text-slate-400">
                  {device.ipAddress}:{device.sshPort}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-950 px-2 py-0.5 text-[10px] font-medium">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      status === 'connected'
                        ? 'bg-emerald-500'
                        : status === 'connecting'
                          ? 'bg-sky-400 animate-pulse'
                          : status === 'error'
                            ? 'bg-rose-500'
                            : 'bg-slate-400'
                    }`}
                  />
                  <span
                    className={
                      status === 'connected'
                        ? 'text-emerald-400'
                        : status === 'error'
                          ? 'text-rose-400'
                          : 'text-slate-300'
                    }
                  >
                    {status === 'connected'
                      ? 'Conectado'
                      : status === 'connecting'
                        ? 'Conectando...'
                        : status === 'error'
                          ? 'Erro'
                          : 'Desconectado'}
                  </span>
                </span>
              </div>
              <p className="text-[11px] text-slate-400 truncate mt-0.5">
                {companyName ? `${companyName} • ` : ''}
                {device.brand}
                {device.model ? ` ${device.model}` : ''} — {statusMessage}
              </p>
            </div>
          </div>

          {/* Toolbar Actions */}
          <div className="flex items-center gap-1.5 shrink-0">
            {showEnableBtn && status === 'connected' && (
              <button
                type="button"
                onClick={() => {
                  sendJson({ type: 'enable' });
                  termRef.current?.focus();
                }}
                title="Enviar comando enable (modo privilegiado #)"
                className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-medium text-amber-400 hover:bg-amber-500/20 cursor-pointer"
              >
                <Shield className="h-3.5 w-3.5" />
                Enable
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                termRef.current?.clear();
                termRef.current?.focus();
              }}
              title="Limpar tela do terminal"
              className="rounded-lg border border-slate-700 bg-slate-950 p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
            >
              <Eraser className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => setReconnectSeq((n) => n + 1)}
              title="Reconectar sessão"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Reconectar
            </button>

            <button
              type="button"
              onClick={() => setFullscreen((v) => !v)}
              title={fullscreen ? 'Restaurar janela' : 'Tela cheia'}
              className="rounded-lg border border-slate-700 bg-slate-950 p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
            >
              {fullscreen ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={onClose}
              title="Encerrar sessão e fechar"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-400 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Live Terminal Viewport (always crisp dark console regardless of page theme) */}
        <div
          className="flex-1 overflow-hidden p-2.5"
          style={{ backgroundColor: '#0b1018' }}
          onClick={() => termRef.current?.focus()}
        >
          <div ref={containerRef} className="h-full w-full" />
        </div>
      </div>
    </div>
  );
};
