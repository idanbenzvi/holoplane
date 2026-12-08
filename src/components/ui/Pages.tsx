import { motion } from 'motion/react';
import { COLOR, clockSeconds, clockText } from '../../lib/health.ts';
import { pageUrl, type Placed } from '../../lib/pagerduty.ts';
import { nameOf, type Topology } from '../../lib/topology.ts';

/** A page's tone: an open alert, so a state colour. High urgency is critical, low is a warning. */
export const pageTone = (p: Placed) => COLOR[p.urgency === 'high' ? 'crit' : 'warn'];

/** One page in a line: what fired, from where, since when, and who has it. */
export function PageLine({ page, base }: { page: Placed; base: string }) {
  const href = pageUrl(base, page.id);
  return (
    <div className="page-line">
      <span className={`page-mark ${page.urgency === 'high' && page.status === 'triggered' ? 'page-mark-crit' : ''}`} style={{ color: pageTone(page) }} aria-hidden="true" />
      <span className="page-text">
        <b>{page.title}</b>
        <small>
          #{page.number} · {page.status === 'acknowledged' ? `acknowledged by ${page.assignee ?? 'someone'}` : `${page.urgency} urgency, triggered`} {clockText(page.since)} · from {page.source}
        </small>
      </span>
      {href && (
        <a className="src page-open" href={href} target="_blank" rel="noopener noreferrer" title={`Open #${page.number} in PagerDuty`}>
          PagerDuty<i className="src-out" aria-hidden="true">↗</i>
        </a>
      )}
    </div>
  );
}

interface Props {
  topo: Topology;
  pages: Placed[];
  /** PagerDuty's web address from the config file, for links; empty until it is set */
  base: string;
  /** when PagerDuty was read, and how often; in a replay, the moment shown */
  read: { live: boolean; at: number; every: number };
  picked: string | null;
  /** a person can ask, and nothing is running */
  canAsk: boolean;
  why: string | undefined;
  onPick: (page: Placed) => void;
  onInvestigate: (page: Placed) => void;
  onSelect: (id: string) => void;
  onClose: () => void;
}

/**
 * Who is being paged, most pressing first. A page whose labels name a node is shown on it; one whose labels name
 * nothing (a business metric, a synthetic check) stays unattributed until an investigation finds where it comes from.
 */
export function PagesPanel({ topo, pages, base, read, picked, canAsk, why, onPick, onInvestigate, onSelect, onClose }: Props) {
  const loose = pages.filter((p) => !p.node).length;
  return (
    <motion.section
      className="plate pages deploy"
      aria-label="Paging in PagerDuty"
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.18 }}
    >
      <div className="plate-scroll">
        <button className="close" onClick={onClose} aria-label="Close">×</button>
        <h2>Paging in PagerDuty</h2>
        <p className="quiet pages-sub">
          {pages.length ? `${pages.length} open, ${loose ? `${loose} tied to nothing on the map` : 'each on its node'}.` : 'Nothing is paging.'}{' '}
          {read.live ? `Read ${clockSeconds(read.at)}, every ${read.every} s.` : `As at ${clockSeconds(read.at)}, replay.`}
        </p>
        <ul className="pages-list">
          {pages.map((p) => {
            const on = p.id === picked;
            return (
              <li key={p.id} className={`pages-item ${on ? 'pages-item-on' : ''}`} style={{ '--tone': pageTone(p) } as React.CSSProperties}>
                <button className="pages-pick" aria-expanded={on} onClick={() => onPick(p)}>
                  <PageLine page={p} base="" />
                </button>
                <p className="pages-where">
                  {p.node ? (
                    <>
                      Pages for{' '}
                      <button className="chip chip-node" onClick={() => onSelect(p.node!)}>{nameOf(topo, p.node)}</button>
                      <small>by {p.via}</small>
                    </>
                  ) : (
                    <em>Its labels name nothing on the map.</em>
                  )}
                </p>
                {on && (
                  <div className="pages-detail">
                    <p className="pages-labels" aria-label="Labels">
                      {Object.entries(p.labels).map(([k, v]) => <code key={k}>{k}={v}</code>)}
                      <code>service={p.service}</code>
                    </p>
                    <div className="pages-actions">
                      <button className="btn btn-claim btn-small" disabled={!canAsk} title={why} onClick={() => onInvestigate(p)}>
                        {p.node ? `Investigate #${p.number}` : 'Ask where it comes from'}
                      </button>
                      {pageUrl(base, p.id) ? (
                        <a className="btn btn-small" href={pageUrl(base, p.id)!} target="_blank" rel="noopener noreferrer">Open in PagerDuty ↗</a>
                      ) : (
                        <small>Set sources.pagerduty.url in the config file to open it in PagerDuty.</small>
                      )}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        <p className="quiet key">
          Pages don't colour the map: the same alert often reaches Grafana too. A page tied to nothing can be tied by its
          labels, or by sources.pagerduty.services in the config file.
        </p>
      </div>
    </motion.section>
  );
}
