import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import type { Investigation } from '../../lib/findings.ts';
import type { Placed } from '../../lib/pagerduty.ts';
import Orb from '../reactbits/Orb.tsx';

interface Props {
  open: boolean;
  onOpen: (open: boolean) => void;
  /** the running investigation: one at a time */
  running: Investigation | null;
  /** why asking is not possible now (no service), or undefined */
  why: string | undefined;
  /** who answers: the configured runner's label */
  agent: string;
  /** the moment asked about */
  clock: string;
  live: boolean;
  /** the selected node, offered as what the question is about */
  node: { id: string; name: string } | null;
  /** the picked PagerDuty page, offered the same way */
  page: Placed | null;
  suggestions: string[];
  /** where the orb sits: clear of the side panels and the timeline */
  right: number;
  /** resolves true once the investigation has started */
  onAsk: (question: string, nodes: string[], page: string | undefined) => Promise<boolean>;
  onShowRunning: () => void;
}

/**
 * The orb: ask anything about the system, at the moment shown. The question goes to the configured investigation
 * runner, the same path as Investigate, with the selected node or page it is about. Answers come back as claims.
 */
export function Ask({ open, onOpen, running, why, agent, clock, live, node, page, suggestions, right, onAsk, onShowRunning }: Props) {
  const [text, setText] = useState('');
  const [aboutNode, setAboutNode] = useState(true);
  const [aboutPage, setAboutPage] = useState(true);
  const [sending, setSending] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { setAboutNode(true); }, [node?.id]);
  useEffect(() => { setAboutPage(true); }, [page?.id]);
  useEffect(() => { if (open) input.current?.focus(); }, [open]);

  /** the running agent waits for a person to allow or deny something */
  const needs = running?.asks?.filter((a) => a.status === 'waiting').length ?? 0;
  const blocked = why ?? (running
    ? needs ? `${running.agent} is waiting for your answer on "${running.request.question}".` : `${running.agent} is still on "${running.request.question}". One question at a time.`
    : undefined);
  const send = () => {
    const q = text.trim();
    if (!q || blocked || sending) return;
    setSending(true);
    onAsk(q, aboutNode && node ? [node.id] : [], aboutPage && page ? page.id : undefined)
      .then((started) => { if (started) { setText(''); onOpen(false); } })
      .finally(() => setSending(false));
  };

  return (
    <div className="ask-dock" style={{ right }}>
      <AnimatePresence>
        {open && (
          <motion.form
            key="ask"
            className="plate ask"
            role="dialog"
            aria-label="Ask about the system"
            initial={{ opacity: 0, y: 10, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.97 }}
            transition={{ duration: 0.18 }}
            onSubmit={(e) => { e.preventDefault(); send(); }}
            onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onOpen(false); } }}
          >
            <button type="button" className="close" onClick={() => onOpen(false)} aria-label="Close">×</button>
            <h2>Ask about the system</h2>
            <textarea
              ref={input}
              rows={3}
              value={text}
              maxLength={2000}
              placeholder="Why is checkout failing? What changed before ledger-db slowed? Who reads billing.events?"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
            />
            <p className="ask-about">
              <span className="chip">at {clock}{live ? ', live' : ', replay'}</span>
              {node && (
                <button type="button" className="chip chip-toggle" aria-pressed={aboutNode} onClick={() => setAboutNode((v) => !v)} title={aboutNode ? 'Leave it out' : 'Ask about it'}>
                  about {node.name}
                </button>
              )}
              {page && (
                <button type="button" className="chip chip-toggle" aria-pressed={aboutPage} onClick={() => setAboutPage((v) => !v)} title={aboutPage ? 'Leave it out' : 'Ask about it'}>
                  PagerDuty #{page.number}
                </button>
              )}
            </p>
            {suggestions.length > 0 && !text && (
              <div className="ask-try" aria-label="Questions to start from">
                {suggestions.map((s) => (
                  <button type="button" key={s} className="ask-suggestion" onClick={() => { setText(s); input.current?.focus(); }}>{s}</button>
                ))}
              </div>
            )}
            <div className="ask-foot">
              <small>
                {blocked ?? <>{agent} answers. Its findings come back as claims, each with evidence to check.</>}
              </small>
              {running && !why ? (
                <button type="button" className="btn btn-small" onClick={onShowRunning}>Show it</button>
              ) : (
                <button type="submit" className="btn btn-claim" disabled={!text.trim() || !!blocked || sending}>Ask</button>
              )}
            </div>
          </motion.form>
        )}
      </AnimatePresence>
      <button
        className={`orb-button ${running ? 'orb-busy' : ''} ${needs ? 'orb-needs' : ''}`}
        aria-label={needs ? `${running!.agent} is waiting for your answer` : running ? `${running.agent} is investigating. Ask about the system` : 'Ask about the system'}
        aria-expanded={needs ? undefined : open}
        title={needs ? `${running!.agent} is waiting for your answer` : running ? `${running.agent} is investigating` : 'Ask about the system (a)'}
        onClick={() => (needs ? onShowRunning() : onOpen(!open))}
      >
        <Orb
          colors={['#b49cff', '#8b7cf6', '#2a2148']}
          backgroundColor="#07090d"
          size={0.94}
          glow={running ? 1.9 : 1.4}
          highlight={1.1}
          hoverIntensity={0.7}
          speed={running ? 2.2 : 0.7}
          forceHoverState={!!running || open}
          dpr={2}
        />
        <span className="orb-label">{needs ? 'Needs you' : running ? 'Working' : 'Ask'}<kbd>a</kbd></span>
      </button>
    </div>
  );
}
