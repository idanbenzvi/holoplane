import { motion } from 'motion/react';
import { minuteAt } from '../../lib/demo.ts';
import { CONFIDENCE, ROLE_LABEL, ROLES, SOURCE_LABEL, type Ask, type Claim, type Confidence, type Investigation, type Review, type Role } from '../../lib/findings.ts';
import { clockText } from '../../lib/health.ts';
import { nameOf, type Topology } from '../../lib/topology.ts';

const HEADING: Record<Role, string> = { cause: 'Cause', contributing: 'Contributing', effect: 'Effects', 'ruled-out': 'Ruled out' };
const safe = (url: string) => /^https?:\/\//.test(url);

export function ConfidenceMeter({ value }: { value: Confidence }) {
  const lit = CONFIDENCE.length - CONFIDENCE.indexOf(value);
  return (
    <span className="conf" aria-label={`${value} confidence`}>
      {CONFIDENCE.map((_, i) => <i key={i} className={i < lit ? 'on' : ''} />)}
      <em>{value}</em>
    </span>
  );
}

interface CardProps {
  topo: Topology;
  claim: Claim;
  /** in the inspector the node is already named */
  onSelect?: (id: string) => void;
  onReview: (review: Review) => void;
}

/** One claim: what the agent says about a node, how sure it is, the evidence, and a person's verdict. */
export function ClaimCard({ topo, claim, onSelect, onReview }: CardProps) {
  const toggle = (r: Exclude<Review, null>) => onReview(claim.review === r ? null : r);
  return (
    <div className={`claim claim-${claim.role} ${claim.review ? `claim-${claim.review}` : ''}`}>
      <div className="claim-head">
        {onSelect ? (
          <button className="claim-node" onClick={() => onSelect(claim.node)}>{nameOf(topo, claim.node)}</button>
        ) : (
          <b className="claim-role">{ROLE_LABEL[claim.role]}</b>
        )}
        <ConfidenceMeter value={claim.confidence} />
      </div>
      <p>{claim.summary}</p>
      <ul className="evidence">
        {claim.evidence.map((e, i) => (
          <li key={i}>
            <b>{SOURCE_LABEL[e.source]}</b>
            <span>
              {e.text}
              {e.at && <small>{clockText(minuteAt(e.at))}</small>}
              {e.query && <code>{e.query}</code>}
              {e.url && safe(e.url) && <a href={e.url} target="_blank" rel="noreferrer noopener">Open in {SOURCE_LABEL[e.source]}</a>}
            </span>
          </li>
        ))}
      </ul>
      <div className="verdict" role="group" aria-label={`Your verdict on the claim about ${nameOf(topo, claim.node)}`}>
        <button aria-pressed={claim.review === 'accepted'} onClick={() => toggle('accepted')}>{claim.review === 'accepted' ? 'Accepted' : 'Accept'}</button>
        <button aria-pressed={claim.review === 'rejected'} onClick={() => toggle('rejected')}>{claim.review === 'rejected' ? 'Rejected' : 'Reject'}</button>
      </div>
    </div>
  );
}

const ANSWERED: Record<Exclude<Ask['status'], 'waiting'>, string> = { allowed: 'Allowed', denied: 'Denied', withdrawn: 'Not answered in time' };

/**
 * The agent wants something its runner does not allow, and waits for a person. It shows Claude Code's own sentence
 * and the exact command or input: approve what you have read. Allowing covers this one use only.
 */
function AskCard({ ask, agent, onAnswer }: { ask: Ask; agent: string; onAnswer: (answer: 'allow' | 'deny') => void }) {
  return (
    <div className="perm" role="alert" aria-label={`${agent} asks to use ${ask.tool}`}>
      <p className="perm-title">{ask.title}</p>
      <code className="perm-detail">{ask.detail}</code>
      {ask.reason && <small>{ask.reason}</small>}
      <div className="perm-actions">
        <button className="btn btn-small" onClick={() => onAnswer('deny')}>Deny</button>
        <button className="btn btn-small btn-primary" onClick={() => onAnswer('allow')}>Allow once</button>
      </div>
    </div>
  );
}

interface PanelProps {
  topo: Topology;
  investigations: Investigation[];
  shown: Investigation;
  onShow: (id: string) => void;
  onSelect: (id: string) => void;
  onReview: (node: string, review: Review) => void;
  onStop: () => void;
  onAnswer: (ask: string, answer: 'allow' | 'deny') => void;
  onClose: () => void;
}

export function InvestigationPanel({ topo, investigations, shown, onShow, onSelect, onReview, onStop, onAnswer, onClose }: PanelProps) {
  const inv = shown;
  const index = investigations.findIndex((i) => i.id === inv.id);
  const last = inv.steps.at(-1);
  const took = inv.finishedAt ? Math.max(1, Math.round((Date.parse(inv.finishedAt) - Date.parse(inv.startedAt)) / 1000)) : 0;
  const card = (c: Claim) => <ClaimCard key={c.node} topo={topo} claim={c} onSelect={onSelect} onReview={(r) => onReview(c.node, r)} />;
  const asks = inv.asks ?? [];
  const open = asks.filter((a) => a.status === 'waiting');
  const answered = asks.filter((a) => a.status !== 'waiting');

  return (
    <motion.aside className="plate right deploy findings" exit={{ x: 24, opacity: 0 }} transition={{ duration: 0.2 }} aria-label="Investigation">
      <div className="plate-scroll">
        <button className="close" onClick={onClose} aria-label="Hide findings">×</button>
        <p className="kicker">
          {inv.agent} · {inv.request.trigger === 'rule' ? 'started by the notification rule' : 'asked by a person'}
        </p>
        <h1>{inv.request.question}</h1>
        {inv.request.focus && (inv.request.focus.nodes.length > 0 || inv.request.focus.page) && (
          <p className="inv-focus">
            Asked about{' '}
            {inv.request.focus.page && (
              <span className="chip chip-page" title={inv.request.focus.page.title}>PagerDuty #{inv.request.focus.page.number}: {inv.request.focus.page.title}</span>
            )}
            {inv.request.focus.nodes.map((id) => (
              <button key={id} className="chip chip-node" onClick={() => onSelect(id)}>{nameOf(topo, id)}</button>
            ))}
          </p>
        )}
        {investigations.length > 1 && (
          <div className="inv-pick" role="group" aria-label="Investigations">
            <button className="btn btn-small" disabled={index >= investigations.length - 1} onClick={() => onShow(investigations[index + 1].id)} aria-label="Older">‹</button>
            <span className="num">{investigations.length - index} of {investigations.length}</span>
            <button className="btn btn-small" disabled={index <= 0} onClick={() => onShow(investigations[index - 1].id)} aria-label="Newer">›</button>
          </div>
        )}

        {inv.status === 'running' && (
          <div className="inv-status inv-running" role="status">
            <i className="scanbar" aria-hidden="true" />
            <span>
              {open.length ? `Waiting for you: ${open.length === 1 ? 'one request' : `${open.length} requests`}` : last ? last.text : 'Starting the agent'}
              <small>{inv.steps.length} checks, {inv.claims.length} claims so far</small>
            </span>
            <button className="btn btn-small" onClick={onStop}>Stop</button>
          </div>
        )}
        {open.map((a) => <AskCard key={a.id} ask={a} agent={inv.agent} onAnswer={(answer) => onAnswer(a.id, answer)} />)}
        {inv.status === 'done' && (
          <p className="inv-status">
            Done in {took}s, about {clockText(minuteAt(inv.request.at))}
            {inv.run?.costUsd !== undefined && <small>About ${inv.run.costUsd.toFixed(2)}{inv.run.turns ? ` over ${inv.run.turns} turns` : ''}, as Claude Code estimates it</small>}
          </p>
        )}
        {inv.status === 'failed' && <p className="inv-status inv-failed">Ended early: {inv.problems.at(-1)}</p>}
        {inv.summary && <p className="inv-summary">{inv.summary}</p>}

        {ROLES.map((role) => {
          const claims = inv.claims.filter((c) => c.role === role);
          if (!claims.length) return null;
          return (
            <section key={role}>
              <h2>{HEADING[role]} <em className="num">{claims.length}</em></h2>
              {role === 'effect' ? (
                claims.map((c) => (
                  <details key={c.node} className={`claim-row ${c.review ? `claim-${c.review}` : ''}`}>
                    <summary>
                      <span>{nameOf(topo, c.node)}</span>
                      <ConfidenceMeter value={c.confidence} />
                    </summary>
                    {card(c)}
                  </details>
                ))
              ) : (
                claims.map(card)
              )}
            </section>
          );
        })}

        {inv.steps.length > 0 && (
          <details className="inv-steps">
            <summary>What it checked <em className="num">{inv.steps.length}</em></summary>
            <ol>
              {inv.steps.map((s, i) => (
                <li key={i}>
                  {s.node ? <button onClick={() => onSelect(s.node!)}>{s.text}</button> : s.text}
                </li>
              ))}
            </ol>
          </details>
        )}
        {answered.length > 0 && (
          <details className="inv-steps">
            <summary>What it asked you <em className="num">{answered.length}</em></summary>
            <ol>
              {answered.map((a) => (
                <li key={a.id}>
                  <b>{ANSWERED[a.status as Exclude<Ask['status'], 'waiting'>]}</b>: {a.title}
                  <code className="perm-detail">{a.detail}</code>
                </li>
              ))}
            </ol>
          </details>
        )}
        {inv.problems.length > 0 && (
          <>
            <h2>Problems <em className="num">{inv.problems.length}</em></h2>
            {inv.problems.map((p, i) => <p key={i} className="inv-problem">{p}</p>)}
          </>
        )}
        {inv.run?.session && (
          <p className="quiet key">
            Ask the agent more in a terminal: <code className="resume">claude --resume {inv.run.session}</code>
          </p>
        )}
        <p className="quiet key">Claims by {inv.agent}, not facts: the map keeps its colours. Accept or reject each claim; a rejected claim leaves the map.</p>
      </div>
    </motion.aside>
  );
}
