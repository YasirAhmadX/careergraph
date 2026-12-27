import { ArrowUpRight, ChevronRight, Eye, EyeOff, Home, MessageCircle, Search, Settings, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { GROUPS, words, type Excerpt, type GraphData, type GraphNode, type Group } from "../lib/graph-types";
import { sections } from "../lib/sections";
import { firstView, remember, VIEWS, type View, type ViewClass, type ViewName } from "../lib/views/view";
import { askLink } from "./icons";

/** A drawing is only downloaded when it is shown. */
const DRAWINGS: Record<ViewName, { name: string; hint: string; load: () => Promise<ViewClass> }> = {
  cloud: { name: "Glass cloud", hint: "Drag to turn, scroll to zoom, click a ball to open it.", load: async () => (await import("../lib/views/cloud")).Cloud },
  city: { name: "City", hint: "Towers are projects and jobs, floors are their skills. Drag to move, scroll to zoom.", load: async () => (await import("../lib/views/city")).City },
  sky: { name: "Star chart", hint: "Figures are projects and jobs, stars are skills. Drag to move, scroll to zoom.", load: async () => (await import("../lib/views/sky")).Sky },
};
/** The owner's choice stands in the page and not in the props, so that the host can change it after the build: scripts/hosted/settings.mjs. */
const start = () => firstView(document.querySelector<HTMLElement>("[data-view]")?.dataset.view);
const KINDS = (Object.keys(GROUPS) as Group[]).filter((g) => g !== "person");

type State = { pick: string } | { theme: number } | { set: string[] } | { group: Group; category: string };
const NONE: State = { pick: "" };

/** The selection lives after the # in the address, so a view can be linked to and Back works. */
function read(): State {
  const at = new URLSearchParams(location.hash.slice(1));
  if (at.has("theme")) return { theme: Number(at.get("theme")) };
  const [group, ...category] = (at.get("in") ?? "").split("/");
  if (group && group in GROUPS) return { group: group as Group, category: category.join("/") };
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
  const [view, setView] = useState(start);
  const [scene, setScene] = useState<View>();
  const panel = useRef<HTMLElement>(null);
  const side = useRef<HTMLDivElement>(null);
  const [data, setData] = useState<GraphData>();
  const [texts, setTexts] = useState<Record<string, Excerpt>>({});
  const [state, setState] = useState<State>(read);
  const [hidden, setHidden] = useState<Set<Group>>(new Set());
  const [query, setQuery] = useState("");
  const [tools, setTools] = useState(false);
  const [open, setOpen] = useState<Set<Group | "themes">>(() => new Set(["group" in state ? state.group : "project"]));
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
        const [Drawn] = await Promise.all([DRAWINGS[view].load(), document.fonts.load('600 20px "Geist Variable"')]);
        if (!current) return;
        drawn = new Drawn(area, data, (id) => { location.hash = id ? link("node", id) : ""; });
        setScene(drawn);
      } catch {
        if (current) setProblem("This browser can't draw this view. Try another one with the gear, or search the graph: every node still opens.");
      }
    })();
    return () => {
      current = false;
      drawn?.close();
      setScene(undefined);
    };
  }, [data, view]);
  const change = (name: ViewName) => { remember(name); setProblem(""); setView(name); };

  const shelves = useMemo(() => (data ? sections(data.nodes, KINDS) : []), [data]);
  const shownSet = useMemo(() => {
    if (!data) return undefined;
    if ("set" in state) return state.set;
    if ("group" in state) return shelves.find((s) => s.group === state.group)?.categories.find((c) => c.name === state.category)?.ids;
    return "theme" in state ? data.nodes.filter((n) => n.theme === state.theme).map((n) => n.id) : undefined;
  }, [data, shelves, state]);

  useEffect(() => {
    if (!scene || !box.current) return;
    const cover = () => {
      const area = box.current!.getBoundingClientRect();
      const wide = area.width > 736;
      const open = panel.current?.getBoundingClientRect();
      scene.cover({
        left: wide ? side.current!.offsetLeft + side.current!.offsetWidth : 0,
        top: wide ? 0 : 60,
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
  const category = "group" in state && shownSet ? state : undefined;
  const title = theme ? { kind: "Theme", name: theme.name } : category ? { kind: GROUPS[category.group], name: category.category } : { kind: "Used for the answer", name: "What the answer drew on" };
  // The node that is itself the heading needs no mention in its own list.
  const members = data && shownSet ? data.nodes.filter((n) => shownSet.includes(n.id) && !(category && n.name === category.category)).sort((a, b) => b.degree - a.degree) : [];
  const wanted = query.trim().toLowerCase();
  const hits = data && wanted ? data.nodes.filter((n) => n.name.toLowerCase().includes(wanted)).sort((a, b) => Number(b.name.toLowerCase().startsWith(wanted)) - Number(a.name.toLowerCase().startsWith(wanted)) || b.degree - a.degree).slice(0, 8) : [];
  const go = (id: string) => { setQuery(""); setTools(false); location.hash = link("node", id); };
  const flip = <T,>(now: Set<T>, key: T) => { const next = new Set(now); if (!next.delete(key)) next.add(key); return next; };
  const shelf = (key: Group | "themes", name: string, count: number, rows: { name: string; count?: number; href: string; current: boolean }[]) => {
    const kind = key === "themes" ? undefined : key;
    const [unfolded, gone] = [open.has(key), kind !== undefined && hidden.has(kind)];
    const show = () => { if (kind) setHidden((now) => flip(now, kind)); };
    return (
      <section className={`shelf${gone ? " gone" : ""}`} key={key}>
        <h2>
          <button type="button" aria-expanded={unfolded} onClick={() => setOpen((now) => flip(now, key))}>
            <ChevronRight size={15} />{kind && <i className={`dot ${kind}`} />}{name}<span>{count}</span>
          </button>
        </h2>
        {kind && (
          <button type="button" className="eye" aria-pressed={gone} aria-label={`Hide ${name.toLowerCase()} in the drawing`} title={gone ? "Show in the drawing" : "Hide in the drawing"} onClick={show}>
            {gone ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        )}
        {unfolded && (
          <ul>
            {rows.map((r) => (
              <li key={r.name}>
                <a href={r.href} aria-current={r.current ? "true" : undefined} onClick={() => { setTools(false); if (gone) show(); }}>{r.name}{r.count !== undefined && <span>{r.count}</span>}</a>
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  };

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
          <button type="button" className="more-tools" onClick={() => setTools(!tools)} aria-expanded={tools} aria-label="Browse by category"><SlidersHorizontal size={17} /></button>
        </form>
        {hits.length > 0 && <ul className="hits">{hits.map((n) => <li key={n.id}><button type="button" onClick={() => go(n.id)}><i className={`dot ${n.group}`} />{n.name}<span>{n.type}</span></button></li>)}</ul>}
        {wanted && data && hits.length === 0 && <p className="hits soft">Nothing in the graph has that name.</p>}
        <nav className="rest" aria-label="Everything in the graph">
          {shelves.map((s) => shelf(s.group, GROUPS[s.group], s.count, s.categories.map((c) => ({
            name: c.name, count: c.count, href: link("in", `${s.group}/${c.name}`), current: "group" in state && state.group === s.group && state.category === c.name,
          }))))}
          {data && data.themes.length > 0 && shelf("themes", "Themes", data.themes.length, data.themes.map((each, i) => ({ name: each.name, href: link("theme", i), current: "theme" in state && state.theme === i })))}
        </nav>
      </div>
      {(node || theme || members.length > 0) && data ? (
        <aside className="node-panel" ref={panel} aria-live="polite">
          <a className="round" href="#" aria-label="Close"><X size={18} /></a>
          {node && <Details key={node.id} node={node} data={data} texts={texts} />}
          {!node && (
            <>
              <p className="kind">{category && <i className={`dot ${category.group}`} />}{title.kind}</p>
              <h2>{title.name}</h2>
              {theme && <p>{theme.summary}</p>}
              <p className="chips">{members.map((n) => <a key={n.id} href={link("node", n.id)}><i className={`dot ${n.group}`} />{n.name}</a>)}</p>
            </>
          )}
        </aside>
      ) : (
        data && !problem && <p className="hint">{counts.nodes} nodes and {counts.links} links. {DRAWINGS[view].hint}</p>
      )}
      {data && (
        <div className="corner">
          <button type="button" className="round" popoverTarget="look" aria-label="Change how the graph is drawn" title="Change how the graph is drawn"><Settings size={18} /></button>
          {!problem && <button type="button" className="round" onClick={() => { location.hash = ""; setState(NONE); scene?.home(); }} aria-label="Show the whole graph" title="Show the whole graph"><Home size={18} /></button>}
          <div id="look" className="look" popover="auto" role="radiogroup" aria-labelledby="look-title">
            <p id="look-title">Draw the graph as</p>
            {VIEWS.map((name) => <label key={name}><input type="radio" name="look" checked={view === name} onChange={() => change(name)} />{DRAWINGS[name].name}</label>)}
          </div>
        </div>
      )}
    </>
  );
}
