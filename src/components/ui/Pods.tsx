import { useState } from 'react';
import { COLOR, type PodMetrics, type WorkloadReport } from '../../lib/health.ts';
import { heapSource, podSource, RUNTIME_NAME, workloadSource, type Runtime } from '../../lib/sources.ts';
import type { TopoNode } from '../../lib/topology.ts';
import { Source, type Opener } from './Source.tsx';

const MiB = 2 ** 20;
const bytes = (b: number) => (b >= 1024 * MiB ? `${(b / 1024 / MiB).toFixed(1)}G` : `${Math.round(b / MiB)}M`);
const cores = (c: number) => (c >= 10 ? c.toFixed(0) : c >= 1 ? c.toFixed(1) : c.toFixed(2));
const SHOWN = 8;

/**
 * A used-of-ceiling bar, steel: how close to its limit is a fact to read, not a state. Colour is for alerts and k8s
 * facts only, so a pod near its CPU limit stays steel. The tick marks the request.
 */
function Gauge({ used, ceiling, request }: { used: number; ceiling: number | null; request?: number }) {
  if (!ceiling) return <span className="gauge gauge-open" aria-hidden="true" />;
  return (
    <span className="gauge" aria-hidden="true">
      <i style={{ width: `${Math.min(100, (used / ceiling) * 100)}%` }} />
      {request !== undefined && request < ceiling && <u style={{ left: `${(request / ceiling) * 100}%` }} />}
    </span>
  );
}

interface Props {
  node: TopoNode;
  report: WorkloadReport | null;
  open: Opener;
}

/** The pods behind a selected workload: totals first, then each pod, every number opening its Grafana dashboard. */
export function Pods({ node, report, open }: Props) {
  const [all, setAll] = useState(false);
  if (!report) return <p className="quiet">No pod metrics in Grafana for {node.name}: unknown, not healthy.</p>;
  if (!report.pods.length) return <p className="quiet">No pods running: a cronjob's pods exist only while a job runs.</p>;

  const pods = report.pods;
  const live = pods.filter((p) => p.cpu);
  const sum = (f: (p: PodMetrics) => number | null | undefined) => live.reduce((s, p) => s + (f(p) ?? 0), 0);
  const ready = pods.filter((p) => p.ready).length;
  const looping = pods.some((p) => p.phase === 'CrashLoopBackOff');
  const runtime = report.runtime as Runtime | null;
  const heapMax = live.every((p) => p.heap?.max) ? sum((p) => p.heap?.max) : null;
  const restarts = pods.reduce((s, p) => s + p.restarts, 0);

  return (
    <section className="pods-panel" aria-label={`Pods of ${node.name}`}>
      <h2>
        Pods
        <Source src={workloadSource(node, 'pods')} open={open} className="pods-count">
          <b style={looping || ready === 0 ? { color: COLOR.crit } : undefined}>{ready}/{report.desired}</b> ready
          {restarts > 0 && <> · {restarts} {restarts === 1 ? 'restart' : 'restarts'}</>}
        </Source>
      </h2>

      <div className="pods-totals">
        <Source src={workloadSource(node, 'cpu')} open={open} className="pods-total">
          <small>CPU, all pods</small>
          <b>{live.length ? cores(sum((p) => p.cpu!.used)) : '—'}</b>
          <span className="of">of {cores(sum((p) => p.cpu!.limit))} cores</span>
          <Gauge used={sum((p) => p.cpu!.used)} ceiling={sum((p) => p.cpu!.limit)} request={sum((p) => p.cpu!.request)} />
        </Source>
        <Source src={workloadSource(node, 'memory')} open={open} className="pods-total">
          <small>Memory</small>
          <b>{live.length ? bytes(sum((p) => p.memory!.used)) : '—'}</b>
          <span className="of">of {bytes(sum((p) => p.memory!.limit))}</span>
          <Gauge used={sum((p) => p.memory!.used)} ceiling={sum((p) => p.memory!.limit)} request={sum((p) => p.memory!.request)} />
        </Source>
        {runtime ? (
          <Source src={heapSource(node, runtime, null)} open={open} className="pods-total">
            <small>{RUNTIME_NAME[runtime]} heap</small>
            <b>{live.length ? bytes(sum((p) => p.heap?.used)) : '—'}</b>
            <span className="of">{heapMax ? `of ${bytes(heapMax)}` : 'no ceiling'}</span>
            <Gauge used={sum((p) => p.heap?.used)} ceiling={heapMax} />
          </Source>
        ) : (
          <span className="pods-total src-off" title={`${node.tech?.join(', ') || 'This runtime'} exports no heap metric.`}>
            <small>Heap</small>
            <b className="muted">—</b>
            <span className="of">not exported</span>
          </span>
        )}
      </div>

      <div className="pods-table">
        <div className="pods-row pods-head">
          <span>Pod</span>
          <span>CPU</span>
          <span>Memory</span>
          <span>Heap</span>
        </div>
        {(all ? pods : pods.slice(0, SHOWN)).map((p) => (
          <div key={p.name} className="pods-row">
            <span className="pod-name" title={p.name}>
              {p.name.slice(p.name.lastIndexOf('-') + 1)}
              {p.phase === 'CrashLoopBackOff' ? (
                <em style={{ color: COLOR.crit }}>↻ {p.restarts}</em>
              ) : p.phase === 'Pending' ? (
                <em className="muted">pending</em>
              ) : (
                p.restarts > 0 && <em className="muted">↻ {p.restarts}</em>
              )}
            </span>
            {p.cpu ? (
              <Source src={podSource(node, p.name, 'cpu')} open={open} className="pod-cell">
                <span>{cores(p.cpu.used)}</span>
                <Gauge used={p.cpu.used} ceiling={p.cpu.limit} request={p.cpu.request} />
              </Source>
            ) : <span className="pod-cell muted">no data</span>}
            {p.memory ? (
              <Source src={podSource(node, p.name, 'memory')} open={open} className="pod-cell">
                <span>{bytes(p.memory.used)}</span>
                <Gauge used={p.memory.used} ceiling={p.memory.limit} request={p.memory.request} />
              </Source>
            ) : <span className="pod-cell muted">no data</span>}
            {runtime && p.heap ? (
              <Source src={heapSource(node, runtime, p.name)} open={open} className="pod-cell">
                <span>{bytes(p.heap.used)}</span>
                <Gauge used={p.heap.used} ceiling={p.heap.max} />
              </Source>
            ) : <span className="pod-cell muted">{runtime ? 'no data' : '—'}</span>}
          </div>
        ))}
      </div>
      {pods.length > SHOWN && (
        <button className="btn btn-small pods-more" onClick={() => setAll((v) => !v)}>
          {all ? 'Show fewer' : `Show all ${pods.length} pods`}
        </button>
      )}
      <p className="quiet key">
        Bars run to each limit; the tick is the request.{' '}
        {open(workloadSource(node, 'pods')).href ? 'Any number opens its Grafana dashboard.' : 'Set sources.grafana.url in the config file to open these numbers in Grafana.'}
      </p>
    </section>
  );
}
