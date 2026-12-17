import { useMemo, useState } from 'react';

/**
 * Tiny client island demonstrating the pattern for future WebGPU / WebLLM demos.
 * No model download — just a local toy "attention" visual.
 */
export default function InteractiveDemo() {
  const [query, setQuery] = useState('agent harness');
  const corpus = useMemo(
    () => [
      'agent harnesses',
      'evaluation benchmarks',
      'sandboxed tool use',
      'financial AI',
      'prosthetic vision',
      'visual SLAM',
      'loop closure',
    ],
    [],
  );

  const scored = useMemo(() => {
    const q = query.trim().toLowerCase();
    return corpus
      .map((item) => {
        if (!q) return { item, score: 0 };
        const tokens = q.split(/\s+/);
        const hits = tokens.filter((t) => item.toLowerCase().includes(t)).length;
        return { item, score: hits / tokens.length };
      })
      .sort((a, b) => b.score - a.score);
  }, [corpus, query]);

  return (
    <div
      style={{
        padding: '1.15rem',
        borderRadius: 14,
        border: '1px solid rgba(15,23,42,0.12)',
        background: 'rgba(255,255,255,0.95)',
      }}
    >
      <p
        style={{
          margin: '0 0 0.75rem',
          fontFamily: 'Geist Mono, ui-monospace, monospace',
          fontSize: '0.75rem',
          letterSpacing: '0.08em',
          textTransform: 'uppercase',
          color: '#0f8f84',
        }}
      >
        Demo island · no model download
      </p>
      <label htmlFor="demo-query" style={{ display: 'block', marginBottom: '0.4rem' }}>
        Toy retrieval against local keywords
      </label>
      <input
        id="demo-query"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        style={{
          width: '100%',
          marginBottom: '0.9rem',
          padding: '0.65rem 0.8rem',
          borderRadius: 8,
          border: '1px solid rgba(15,23,42,0.16)',
          background: '#f7f8fa',
          color: '#15202b',
          font: 'inherit',
        }}
      />
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: '0.45rem' }}>
        {scored.map(({ item, score }) => (
          <li
            key={item}
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              gap: '1rem',
              padding: '0.55rem 0.7rem',
              borderRadius: 8,
              background: `rgba(15,143,132,${0.06 + score * 0.22})`,
              border: '1px solid rgba(15,143,132,0.16)',
            }}
          >
            <span>{item}</span>
            <span style={{ fontFamily: 'Geist Mono, ui-monospace, monospace', color: '#6b7c8c' }}>
              {(score * 100).toFixed(0)}%
            </span>
          </li>
        ))}
      </ul>
      <p style={{ margin: '0.85rem 0 0', color: '#6b7c8c', fontSize: '0.92rem' }}>
        Future pages can swap this island for WebLLM / transformers.js / Neuronpedia-style
        explorers — JS loads only on the page that mounts the island.
      </p>
    </div>
  );
}
