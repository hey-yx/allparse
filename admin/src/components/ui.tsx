import { useEffect, useRef, useState } from 'react';
import { Button } from '@umami/react-zen';
import { IconCheck, IconCopy } from './Icons';

async function writeClipboard(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = value;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  }
}

interface CopyButtonProps {
  value: string;
  label?: string;
  compact?: boolean;
  className?: string;
  variant?: 'default' | 'secondary' | 'outline' | 'ghost' | 'link' | 'destructive';
}

export function CopyButton({ value, label = '复制', compact = false, className, variant = 'outline' }: CopyButtonProps) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(() => () => {
    if (timer.current) window.clearTimeout(timer.current);
  }, []);

  async function onCopy() {
    const ok = await writeClipboard(value);
    if (!ok) return;
    setCopied(true);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1600);
  }

  return (
    <Button
      variant={variant}
      size={compact ? 'icon-sm' : 'sm'}
      className={className}
      onClick={onCopy}
      aria-label={copied ? '已复制' : label}
      title={copied ? '已复制' : label}
    >
      {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
      {!compact && <span>{copied ? '已复制' : label}</span>}
    </Button>
  );
}

export function SampleNote({ text = '样本数据' }: { text?: string }) {
  return (
    <span className="sample-note" title="演示用样本，非实测数据">
      <span className="sample-note__dot" aria-hidden />
      {text}
    </span>
  );
}

export function Delta({ text, good }: { text: string; good: boolean }) {
  return <span className={`kpi__delta ${good ? 'is-good' : 'is-bad'}`}>{text}</span>;
}

export function TierBar({ value, tone = 'brand' }: { value: number; tone?: 'brand' | 'muted' }) {
  return (
    <span className={`tier-bar ${tone === 'muted' ? 'tier-bar--muted' : ''}`}>
      <span style={{ width: `${Math.min(100, Math.max(0, value * 100))}%` }} />
    </span>
  );
}
