import { ArrowUpRight, Home, MessageCircle, Search, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { GROUPS, words, type Excerpt, type GraphData, type GraphNode, type Group } from "../lib/graph-types";
import type { View, ViewClass } from "../lib/views/view";
import { askLink } from "./icons";

/** Three ways to draw the same graph. Each one is only downloaded when it is opened. */
const VIEWS = {
  cloud: { name: "Glass cloud", hint: "Drag to turn, scroll to zoom, click a ball to open it.", load: async (): Promise<ViewClass> => (await import("../lib/views/cloud")).Cloud },
  city: { name: "City", hint: "Towers are projects and jobs, floors are their skills. Drag to move, scroll to zoom.", load: async (): Promise<ViewClass> => (await import("../lib/views/city")).City },
  sky: { name: "Star chart", hint: "Figures are projects and jobs, stars are skills. Drag to move, scroll to zoom.", load: async (): Promise<ViewClass> => (await import("../lib/views/sky")).Sky },
};
type ViewName = keyof typeof VIEWS;
const isView = (name: string | null): name is ViewName => name !== null && name in VIEWS;

/** The view in the address wins over the one used last time. */
function chosenView(): ViewName {
  const asked = new URLSearchParams(location.search).get("view");
  const last = localStorage.getItem("graph-view");
  return isView(asked) ? asked : isView(last) ? last : "cloud";
}

type State = { pick: string } | { theme: number } | { set: string[] };
const NONE: State = { pick: "" };

/** The selection lives after the # in the address, so a view can be linked to and Back works. */
function read(): State {
  const at = new URLSearchParams(location.hash.slice(1));
  if (at.has("theme")) return { theme: Number(at.get("theme")) };
  if (at.has("set")) return { set: (at.get("set") ?? "").split(",").filter(Boolean) };
  return { pick: at.get("node") ?? "" };
}
const link = (key: string, value: string | number) => `#${key}=${encodeURIComponent(value)}`;

function Details({ node, data, texts }: { node: GraphNode; data: GraphData; texts: Record<string, Excerpt> }) {
  const byId = useMemo(() => new Map(data.nodes.map((n) => [n.id, n])), [data]);
  const related = new Map<string, GraphNode[]>();
  const listed = new Set<string>();
  // "Covers" says less than any other relation, so it comes last and only adds what is new.
  for (const l of [...data.links].sort((a, b) => Number(a.type === "COVERS") - Number(b.type === "COVERS"))) {
    const other = l.source === node.id ? l.target : l.target === node.id ? l.source : undefined;
    const found = other && byId.get(other);
    if (found && !listed.has(found.id)) {
      listed.add(found.id);
      const label = words(l.type, l.source === node.id);
      related.set(label, [...(related.get(label) ?? []), found]);
    }
  }
  const theme = data.themes[node.theme];
  return (
    <>
      <p className="kind"><i className={`dot ${node.group}`} />{node.type}{node.when && <span> · {node.when}</span>}</p>
      <h2>{node.name}</h2>
      {node.team && <p className="soft">{node.team}</p>}
      <p>{node.description}</p>
      <p className="links">
        {node.page && <a className="button" href={node.page}>Open its page</a>}
        {node.links.map((l) => <a className="button quiet" key={l.url} href={l.url} target="_blank" rel="noopener">{l.label}<ArrowUpRight size={15} /></a>)}
        <a className="button quiet" href={askLink(node.group === "person" ? "Who are you?" : `Tell me about ${node.name}`)}><MessageCircle size={15} />Ask about it</a>
      </p>
      {[...related].map(([label, nodes]) => (
        <section key={label}>
          <h3>{label} <span className="soft">{nodes.length}</span></h3>
          <p className="chips">{nodes.map((n) => <a key={n.id} href={link("node", n.id)}><i className={`dot ${n.group}`} />{n.name}</a>)}</p>
        </section>
      ))}
      {node.evidence.length > 0 && (
        <section>
          <h3>Where this comes from</h3>
          <ul className="excerpts">
            {node.evidence.flatMap((id) => {
              const e = texts[id];
              if (!e) return [];
              const code = e.kind === "code" || e.kind === "notebook";
              return (
                <li key={id}>
                  <blockquote className={code ? "code" : undefined}>{e.text}</blockquote>
                  <p className="soft">
                    {e.kind === "fact" ? (e.author === "source" ? "Read in the source" : "Checked career profile") : `${e.title}, ${e.place}`}
                    {e.author === "team" && " · by teammates"}
                    {e.url && <a href={e.url} target="_blank" rel="noopener">Open source<ArrowUpRight size={13} /></a>}
                  </p>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {theme && <p className="soft">Part of the theme <a href={link("theme", node.theme)}>{theme.name}</a></p>}
    </>
  );
}

export default function GraphView({ counts }: { counts: { nodes: number; links: number; evidence: number; repositories: number } }) {
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<ViewName>(chosenView);
  const [scene, setScene] = useState<View>();
  const panel = useRef<HTMLElement>(null);
  const side = useRef<HTMLDivElement>(null);
  const [data, setData] = useState<GraphData>();
  const [texts, setTexts] = useState<Record<string, Excerpt>>({});
  const [state, setState] = useState<State>(read);
  const [hidden, setHidden] = useState<Set<Group>>(new Set());
  const [query, setQuery] = useState("");
  const [tools, setTools] = useState(false);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const graph: GraphData = await (await fetch("/graph.json")).json();
        if (current) setData(graph);
        const excerpts: Record<string, Excerpt> = await (await fetch("/evidence.json")).json();
        if (current) setTexts(excerpts);
      } catch {
        if (current) setProblem("The graph didn't load. Check your connection and reload the page.");
      }
    })();
    const move = () => setState(read());
    addEventListener("hashchange", move);
    return () => {
      current = false;
      removeEventListener("hashchange", move);
    };
  }, []);

  useEffect(() => {
    if (!data || !box.current) return;
    const area = box.current;
    let drawn: View | undefined;
    let current = true;
    void (async () => {
      try {
        const [Drawn] = await Promise.all([VIEWS[view].load(), document.fonts.load('600 20px "Geist Variable"')]);
        if (!current) return;
        drawn = new Drawn(area, data, (id) => { location.hash = id ? link("node", id) : ""; });
        setScene(drawn);
      } catch {
        if (current) setProblem("This browser can't draw this view. You can still search the graph and open every node.");
      }
    })();
    return () => {
      current = false;
      drawn?.close();
      setScene(undefined);
    };
  }, [data, view]);

  const change = (name: ViewName) => {
    localStorage.setItem("graph-view", name);
    const at = new URL(location.href);
    at.searchParams.set("view", name);
    history.replaceState(null, "", at);
    setProblem("");
    setView(name);
  };

  const shownSet = useMemo(() => {
    if (!data) return undefined;
    if ("set" in state) return state.set;
    return "theme" in state ? data.nodes.filter((n) => n.theme === state.theme).map((n) => n.id) : undefined;
  }, [data, state]);

  useEffect(() => {
    if (!scene || !box.current) return;
    const cover = () => {
      const area = box.current!.getBoundingClientRect();
      const wide = area.width > 736;
      const open = panel.current?.getBoundingClientRect();
      scene.cover({
        left: wide ? side.current!.offsetLeft + side.current!.offsetWidth : 0,
        top: wide ? 0 : 116,
        right: wide && open ? open.width + 24 : 0,
        bottom: !wide && open ? open.height : wide && !open ? 60 : 0,
      });
    };
    cover();
    addEventListener("resize", cover);
    if (shownSet) scene.light(shownSet);
    else if ("pick" in state && state.pick) scene.pick(state.pick);
    else scene.light(undefined);
    panel.current?.scrollTo(0, 0);
    return () => removeEventListener("resize", cover);
  }, [scene, state, shownSet]);
  useEffect(() => scene?.show(hidden), [scene, hidden]);

  const node = data && "pick" in state ? data.nodes.find((n) => n.id === state.pick) : undefined;
  const theme = data && "theme" in state ? data.themes[state.theme] : undefined;
  const members = data && shownSet ? data.nodes.filter((n) => shownSet.includes(n.id)).sort((a, b) => b.degree - a.degree) : [];
  const wanted = query.trim().toLowerCase();
  const hits = data && wanted ? data.nodes.filter((n) => n.name.toLowerCase().includes(wanted)).sort((a, b) => Number(b.name.toLowerCase().startsWith(wanted)) - Number(a.name.toLowerCase().startsWith(wanted)) || b.degree - a.degree).slice(0, 8) : [];
  const go = (id: string) => { setQuery(""); setTools(false); location.hash = link("node", id); };
  const toggle = (group: Group) => setHidden((now) => { const next = new Set(now); if (!next.delete(group)) next.add(group); return next; });

  return (
    <>
      <div className={`canvas ${view}`} ref={box} role="application" aria-label="Drawing of the graph. Use the search box to reach any node with the keyboard." />
      {!scene && !problem && <p className="graph-wait">Loading the graph…</p>}
      {problem && <p className="graph-wait">{problem}</p>}
      <div className={`tools${tools ? " open" : ""}`} ref={side}>
        <form className="find" role="search" onSubmit={(e) => { e.preventDefault(); if (hits[0]) go(hits[0].id); }}>
          <Search size={17} />
          <label className="hidden-label" htmlFor="find">Find a project, skill or source</label>
          <input id="find" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a project or skill" autoComplete="off" />
          <button type="button" className="more-tools" onClick={() => setTools(!tools)} aria-expanded={tools} aria-label="Filters and themes"><SlidersHorizontal size={17} /></button>
        </form>
        {hits.length > 0 && <ul className="hits">{hits.map((n) => <li key={n.id}><button type="button" onClick={() => go(n.id)}><i className={`dot ${n.group}`} />{n.name}<span>{n.type}</span></button></li>)}</ul>}
        {wanted && data && hits.length === 0 && <p className="hits soft">Nothing in the graph has that name.</p>}
        <div className="views" role="group" aria-label="Ways to see the graph">
          {(Object.keys(VIEWS) as ViewName[]).map((name) => <button type="button" key={name} aria-pressed={view === name} onClick={() => change(name)}>{VIEWS[name].name}</button>)}
        </div>
        <div className="rest">
          <fieldset>
            <legend>Show</legend>
            {(Object.keys(GROUPS) as Group[]).filter((g) => g !== "person").map((g) => (
              <label key={g}><input type="checkbox" checked={!hidden.has(g)} onChange={() => toggle(g)} /><i className={`dot ${g}`} />{GROUPS[g]}</label>
            ))}
          </fieldset>
          <nav aria-label="Themes">
            <h2>Themes</h2>
            {data?.themes.map((t, i) => <a key={t.name} href={link("theme", i)} aria-current={"theme" in state && state.theme === i ? "true" : undefined} onClick={() => setTools(false)}>{t.name}</a>)}
          </nav>
        </div>
      </div>
      {(node || theme || members.length > 0) && data ? (
        <aside className="node-panel" ref={panel} aria-live="polite">
          <a className="round" href="#" aria-label="Close"><X size={18} /></a>
          {node && <Details key={node.id} node={node} data={data} texts={texts} />}
          {!node && (
            <>
              <p className="kind">{theme ? "Theme" : "Used for the answer"}</p>
              <h2>{theme ? theme.name : "What the answer drew on"}</h2>
              {theme && <p>{theme.summary}</p>}
              <p className="chips">{members.map((n) => <a key={n.id} href={link("node", n.id)}><i className={`dot ${n.group}`} />{n.name}</a>)}</p>
            </>
          )}
        </aside>
      ) : (
        data && !problem && <p className="hint">{counts.nodes} nodes and {counts.links} links. {VIEWS[view].hint}</p>
      )}
      {data && !problem && <button type="button" className="round reset" onClick={() => { location.hash = ""; setState(NONE); scene?.home(); }} aria-label="Show the whole graph"><Home size={18} /></button>}
    </>
  );
}
