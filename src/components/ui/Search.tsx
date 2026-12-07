import { motion } from 'motion/react';
import { useState } from 'react';
import { COLOR, type HealthMap } from '../../lib/health.ts';
import type { Topology } from '../../lib/topology.ts';

export function Search({ topo, health, onPick, onClose }: { topo: Topology; health: HealthMap; onPick: (id: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const hits = topo.nodes.filter((n) => n.name.includes(q.toLowerCase()) || n.id.includes(q.toLowerCase())).slice(0, 8);
  return (
    <div className="veil" onClick={onClose}>
      <motion.div className="plate search" initial={{ y: -16, opacity: 0 }} animate={{ y: 0, opacity: 1 }} onClick={(e) => e.stopPropagation()}>
        <input
          autoFocus
          placeholder="Service, topic or store"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && hits[0]) onPick(hits[0].id);
            if (e.key === 'Escape') onClose();
          }}
        />
        {hits.map((n) => (
          <button key={n.id} className="link" onClick={() => onPick(n.id)}>
            <span><b style={{ color: COLOR[health.get(n.id)!.level] }}>● </b>{n.name}</span>
            <small>{n.domain} · {n.kind}{n.owner ? ` · ${n.owner}` : ""}</small>
          </button>
        ))}
      </motion.div>
    </div>
  );
}
