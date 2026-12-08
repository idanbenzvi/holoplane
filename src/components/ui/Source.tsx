import type { ReactNode } from 'react';
import type { MetricSource } from '../../lib/sources.ts';

/** Where a number opens: its dashboard's address, or null while Grafana's address is not set, and the title. */
export type Opener = (src: MetricSource) => { href: string | null; dashboard: string };

interface Props {
  src: MetricSource;
  open: Opener;
  className?: string;
  children: ReactNode;
}

/**
 * A number that opens where it came from: its Grafana dashboard, variables set, around the moment shown. The query
 * is in its title. Until the config file gives Grafana's address, it says where it would open instead.
 */
export function Source({ src, open, className = '', children }: Props) {
  const { href, dashboard } = open(src);
  if (!href) {
    return (
      <span className={`src src-off ${className}`} title={`From Grafana: ${dashboard}\n${src.query}\n\nSet sources.grafana.url in holoplane.config.json to open it.`}>
        {children}
      </span>
    );
  }
  return (
    <a className={`src ${className}`} href={href} target="_blank" rel="noopener noreferrer" title={`Open in Grafana: ${dashboard}\n${src.query}`}>
      {children}
      <i className="src-out" aria-hidden="true">↗</i>
      <span className="sr-only"> (opens {dashboard} in Grafana)</span>
    </a>
  );
}
