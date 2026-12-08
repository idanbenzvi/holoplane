import { COLOR, alertTone, clockSeconds, count, type HealthMap, type Snapshot } from '../../lib/health.ts';
import { flowUnit, lagKey, linkKey, linkTransport, linkWords, nameOf, nodeById, type Topology, type TopoLink } from '../../lib/topology.ts';
import { flowSource, lagSource } from '../../lib/sources.ts';
import type { Bundle } from '../../lib/view.ts';
import { Source, type Opener } from '../ui/Source.tsx';

/** When the numbers were read: live, the last Grafana read and how often; in a replay, the moment shown. */
export interface Sample {
  live: boolean;
  /** demo minute the snapshot is of */
  at: number;
  /** seconds between Grafana reads */
  every: number;
}

interface Props {
  bundle: Bundle;
  topo: Topology;
  snap: Snapshot;
  health: HealthMap;
  sample: Sample;
  /** a drawn end's name: a node's, or a folded block's */
  endName: (drawn: string) => string;
  open: Opener;
  /** clicked: it stays, and its numbers open in Grafana */
  pinned: boolean;
}

const MAX_ROWS = 6;

/**
 * What flows along a hovered link, as Grafana last said: requests or messages a minute against the mean, and for a
 * consumer, how far behind it is. White numbers; a state colour only where an alert fires on that very lag.
 */
export function LinkTip({ bundle, topo, snap, health, sample, endName, open, pinned }: Props) {
  const one = bundle.links.length === 1 ? bundle.links[0] : null;
  const read = sample.live ? `Grafana, read ${clockSeconds(sample.at)} · every ${sample.every} s` : `Grafana at ${clockSeconds(sample.at)} · replay`;
  return (
    <div className={`link-tip ${pinned ? 'link-tip-pinned' : ''}`} role={pinned ? 'dialog' : 'tooltip'} aria-label="What flows along this link">
      <p className="link-tip-title">
        {endName(bundle.from)} <span aria-hidden="true">→</span> {endName(bundle.to)}
        {!one && <small>{bundle.links.length} links</small>}
      </p>
      {one ? <Detail l={one} topo={topo} snap={snap} health={health} open={open} /> : <Rows links={bundle.links} topo={topo} snap={snap} health={health} open={open} />}
      <p className="link-tip-foot">{read}</p>
      <p className="link-tip-foot link-tip-hint">{pinned ? 'Open any number in Grafana. Esc to close.' : 'Click the link to keep this open.'}</p>
    </div>
  );
}

function Detail({ l, topo, snap, health, open }: { l: TopoLink; topo: Topology; snap: Snapshot; health: HealthMap; open: Opener }) {
  const flow = snap.flows[linkKey(l)];
  const lag = l.kind === 'consume' ? snap.lag[lagKey(l)] : undefined;
  const queue = linkTransport(l) !== null && linkTransport(l) !== 'kafka';
  const lagColor = lag ? alertTone(health.get(l.to)?.state?.alerts, 'lag') : null;
  return (
    <dl>
      <dt>Link</dt>
      <dd>{linkWords(l)}</dd>
      <dt>{flowUnit(l)}</dt>
      {flow ? (
        <dd><Source src={flowSource(l, nodeById(topo, l.from), nodeById(topo, l.to))} open={open}><b>{count(flow.perMinute)}</b>/min</Source> <small>mean {count(flow.mean)}</small></dd>
      ) : (
        <dd style={{ color: COLOR.unknown }}>no data</dd>
      )}
      {lag && (
        <>
          <dt>{queue ? 'oldest message' : 'lag'}</dt>
          <dd>
            <Source src={lagSource(l, nameOf(topo, l.from))} open={open}>
              <b style={lagColor ? { color: lagColor } : undefined}>{Math.round(lag.seconds)} s</b>
              {queue ? ' old' : ' behind'}
            </Source> · {count(lag.messages)} waiting <small>mean {lag.mean} s</small>
          </dd>
        </>
      )}
    </dl>
  );
}

/** A folded bundle: each link inside, busiest first. */
function Rows({ links, topo, snap, health, open }: { links: TopoLink[]; topo: Topology; snap: Snapshot; health: HealthMap; open: Opener }) {
  const rate = (l: TopoLink) => snap.flows[linkKey(l)]?.perMinute ?? -1;
  const sorted = [...links].sort((a, b) => rate(b) - rate(a));
  const total = links.reduce((sum, l) => sum + Math.max(0, rate(l)), 0);
  return (
    <>
      <ul>
        {sorted.slice(0, MAX_ROWS).map((l) => {
          const flow = snap.flows[linkKey(l)];
          const lag = l.kind === 'consume' ? snap.lag[lagKey(l)] : undefined;
          const lagColor = lag ? alertTone(health.get(l.to)?.state?.alerts, 'lag') : null;
          return (
            <li key={linkKey(l)}>
              <span>{nameOf(topo, l.from)} → {nameOf(topo, l.to)}</span>
              <span>
                {flow ? <Source src={flowSource(l, nodeById(topo, l.from), nodeById(topo, l.to))} open={open}>{count(flow.perMinute)}/min</Source> : <em style={{ color: COLOR.unknown }}>no data</em>}
                {lag && <em style={lagColor ? { color: lagColor } : undefined}> · {Math.round(lag.seconds)} s behind</em>}
              </span>
            </li>
          );
        })}
      </ul>
      {sorted.length > MAX_ROWS && <p className="link-tip-more">and {sorted.length - MAX_ROWS} more</p>}
      <p className="link-tip-total"><span>All {links.length}</span><b>{count(total)}/min</b></p>
    </>
  );
}
