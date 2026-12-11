/* Explorer: every time slice of the ITPEA databases in one view (filters, scatter plot, table, links).
 *
 * Data: /data/explorer.json, written by the nightly lake sync (notebooks/export_lake.py, write_explorer):
 *   {generated, rows, columns: [{key, label, unit, paths}], datasets: {name: {selection, synced}},
 *    data: {dataset[], machine[], alias[], uuid[], slice[], selected[], <key>[] ...}}
 * The first part of this file (Core) has no DOM access and is also loaded by tests in Node.
 */
(function () {
  "use strict";

  const DATA_URL = "/data/explorer.json";
  const PAGE_SIZE = 50;
  const ID_COLUMNS = ["dataset", "machine", "alias", "slice"];
  const PALETTE = [
    "#1f77b4", "#ff7f0e", "#2ca02c", "#d62728", "#9467bd", "#8c564b", "#e377c2", "#7f7f7f", "#bcbd22", "#17becf",
    "#393b79", "#ad494a", "#8ca252", "#bd9e39", "#843c39", "#7b4173", "#3182bd", "#e6550d", "#31a354", "#756bb1",
    "#636363", "#6baed6", "#fd8d3c", "#74c476", "#9e9ac8", "#969696", "#9c9ede", "#e7ba52", "#d6616b", "#ce6dbd",
  ];
  const DEFAULTS = {
    datasets: null, // null = all datasets in the file
    machines: [], // empty = all machines
    sel: "sel", // all | sel | unsel
    q: "",
    x: "ip",
    y: "b0",
    color: "machine",
    logx: false,
    logy: false,
    xmin: null,
    xmax: null,
    ymin: null,
    ymax: null,
  };

  // ------------------------------------------------------------------ Core (no DOM)

  /** Numeric columns as Float64Array (null -> NaN), the rest unchanged. */
  function prepare(doc) {
    const numeric = doc.columns.map((c) => c.key);
    const data = Object.assign({}, doc.data);
    for (const key of numeric) {
      const src = doc.data[key];
      const arr = new Float64Array(src.length);
      for (let i = 0; i < src.length; i++) arr[i] = src[i] === null ? NaN : src[i];
      data[key] = arr;
    }
    return Object.assign({}, doc, { data: data, n: doc.rows, numeric: numeric });
  }

  function inRange(v, lo, hi) {
    return (lo === null || v >= lo) && (hi === null || v <= hi);
  }

  /** Indices of the rows passing the filters and plottable on the current axes (finite, > 0 on log axes). */
  function filterIndices(db, s) {
    const d = db.data;
    const datasets = s.datasets ? new Set(s.datasets) : null;
    const machines = s.machines && s.machines.length ? new Set(s.machines) : null;
    const q = (s.q || "").trim().toLowerCase();
    const x = d[s.x];
    const y = d[s.y];
    const out = [];
    for (let i = 0; i < db.n; i++) {
      if (datasets && !datasets.has(d.dataset[i])) continue;
      if (machines && !machines.has(d.machine[i])) continue;
      if (s.sel === "sel" && !d.selected[i]) continue;
      if (s.sel === "unsel" && d.selected[i]) continue;
      if (q && d.alias[i].toLowerCase().indexOf(q) < 0) continue;
      const xv = x[i];
      const yv = y[i];
      if (!Number.isFinite(xv) || !Number.isFinite(yv)) continue;
      if ((s.logx && xv <= 0) || (s.logy && yv <= 0)) continue;
      if (!inRange(xv, s.xmin, s.xmax) || !inRange(yv, s.ymin, s.ymax)) continue;
      out.push(i);
    }
    return out;
  }

  function countPulses(db, idx) {
    const seen = new Set();
    for (const i of idx) seen.add(db.data.uuid[i]);
    return seen.size;
  }

  function dashboardUrl(uuid) {
    return "/dashboard/uuid/" + encodeURIComponent(uuid);
  }

  function apiUrl(uuid) {
    return "/scenarios/api/v1.3/simulation/" + encodeURIComponent(uuid);
  }

  function esc(v) {
    return String(v).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
  }

  function fmt(v) {
    if (v === null || v === undefined || (typeof v === "number" && !Number.isFinite(v))) return "";
    if (typeof v !== "number") return String(v);
    if (v !== 0 && (Math.abs(v) >= 1e5 || Math.abs(v) < 1e-3)) return v.toExponential(3);
    return String(Number(v.toPrecision(4)));
  }

  function sortIndices(db, idx, key, dir) {
    if (!key) return idx.slice();
    const col = db.data[key];
    const sign = dir === "desc" ? -1 : 1;
    const numeric = col instanceof Float64Array || key === "slice";
    return idx.slice().sort((a, b) => {
      const va = col[a];
      const vb = col[b];
      if (numeric) {
        const na = Number.isFinite(va);
        const nb = Number.isFinite(vb);
        if (!na || !nb) return na === nb ? 0 : na ? -1 : 1; // missing values last
        return (va - vb) * sign;
      }
      return String(va).localeCompare(String(vb)) * sign;
    });
  }

  function csvFor(db, idx) {
    const esc = (v) => {
      const s = fmt(v);
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const keys = ID_COLUMNS.concat(["uuid", "selected"], db.numeric);
    const head = keys.map((k) => {
      const c = db.columns.find((col) => col.key === k);
      return c && c.unit ? k + " [" + c.unit + "]" : k;
    });
    const lines = [head.join(",")];
    for (const i of idx) lines.push(keys.map((k) => esc(db.data[k][i])).join(","));
    return lines.join("\n") + "\n";
  }

  /** View state <-> URL hash, so a view can be shared as a link. */
  function stateToHash(s) {
    const p = new URLSearchParams();
    if (s.datasets) p.set("ds", s.datasets.join(","));
    if (s.machines.length) p.set("m", s.machines.join(","));
    for (const k of ["sel", "q", "x", "y", "color"]) if (s[k] !== DEFAULTS[k]) p.set(k, s[k]);
    if (s.logx) p.set("logx", "1");
    if (s.logy) p.set("logy", "1");
    for (const k of ["xmin", "xmax", "ymin", "ymax"]) if (s[k] !== null) p.set(k, String(s[k]));
    return p.toString();
  }

  function hashToState(hash, db) {
    const p = new URLSearchParams((hash || "").replace(/^#/, ""));
    const s = Object.assign({}, DEFAULTS, { machines: [] });
    const known = new Set(db ? db.numeric : []);
    if (p.has("ds")) s.datasets = p.get("ds").split(",").filter(Boolean);
    if (p.has("m")) s.machines = p.get("m").split(",").filter(Boolean);
    if (["all", "sel", "unsel"].indexOf(p.get("sel")) >= 0) s.sel = p.get("sel");
    if (p.has("q")) s.q = p.get("q");
    for (const k of ["x", "y"]) if (p.has(k) && (!db || known.has(p.get(k)))) s[k] = p.get(k);
    if (p.has("color") && (!db || known.has(p.get("color")) || ["machine", "dataset"].indexOf(p.get("color")) >= 0)) {
      s.color = p.get("color");
    }
    s.logx = p.get("logx") === "1";
    s.logy = p.get("logy") === "1";
    for (const k of ["xmin", "xmax", "ymin", "ymax"]) {
      const v = parseFloat(p.get(k));
      s[k] = Number.isFinite(v) ? v : null;
    }
    return s;
  }

  const Core = { esc, prepare, filterIndices, countPulses, dashboardUrl, apiUrl, fmt, sortIndices, csvFor, stateToHash, hashToState, DEFAULTS };
  if (typeof module !== "undefined" && module.exports) module.exports = Core;
  if (typeof document === "undefined") return;

  // ------------------------------------------------------------------ UI

  const $ = (id) => document.getElementById(id);
  let db = null;
  let state = null;
  let filtered = []; // rows passing the filters (plotted)
  let lasso = null; // rows selected with box/lasso on the plot, or null
  let tableRows = [];
  let page = 0;
  let sortKey = null;
  let sortDir = "asc";
  let current = null; // row shown in the side panel

  function column(key) {
    return db.columns.find((c) => c.key === key);
  }

  function axisTitle(key) {
    const c = column(key);
    return c ? c.label + (c.unit ? " [" + c.unit + "]" : "") : key;
  }

  function theme() {
    const css = getComputedStyle(document.body);
    return {
      fg: css.getPropertyValue("--md-default-fg-color").trim() || "#222",
      grid: css.getPropertyValue("--md-default-fg-color--lightest").trim() || "#eee",
    };
  }

  function buildControls() {
    const counts = {};
    db.data.dataset.forEach((ds) => (counts[ds] = (counts[ds] || 0) + 1));
    $("ex-datasets").innerHTML = Object.keys(db.datasets)
      .map((ds) => `<label><input type="checkbox" value="${esc(ds)}"> ${esc(ds)} <small>(${counts[ds] || 0})</small></label>`)
      .join("");

    const mcount = {};
    db.data.machine.forEach((m) => (mcount[m] = (mcount[m] || 0) + 1));
    $("ex-machines").innerHTML = Object.keys(mcount)
      .sort()
      .map((m) => `<option value="${esc(m)}">${esc(m)} (${mcount[m]})</option>`)
      .join("");

    const numOptions = db.columns.map((c) => `<option value="${esc(c.key)}">${esc(axisTitle(c.key))}</option>`).join("");
    $("ex-x").innerHTML = numOptions;
    $("ex-y").innerHTML = numOptions;
    $("ex-color").innerHTML =
      '<option value="machine">Machine</option><option value="dataset">Dataset</option>' + numOptions;

    $("ex-sel-hint").textContent =
      "Selected = each database's standard subset: " +
      Object.entries(db.datasets)
        .map(([ds, info]) => `${ds} ${info.selection || "(none)"}`)
        .join(", ") +
      ".";
  }

  function readControls() {
    const num = (id) => {
      const v = parseFloat($(id).value);
      return Number.isFinite(v) ? v : null;
    };
    const ds = Array.from($("ex-datasets").querySelectorAll("input:checked")).map((el) => el.value);
    return {
      datasets: ds.length === Object.keys(db.datasets).length ? null : ds,
      machines: Array.from($("ex-machines").selectedOptions).map((o) => o.value),
      sel: document.querySelector('input[name="ex-sel"]:checked').value,
      q: $("ex-search").value,
      x: $("ex-x").value,
      y: $("ex-y").value,
      color: $("ex-color").value,
      logx: $("ex-logx").checked,
      logy: $("ex-logy").checked,
      xmin: num("ex-xmin"),
      xmax: num("ex-xmax"),
      ymin: num("ex-ymin"),
      ymax: num("ex-ymax"),
    };
  }

  function writeControls(s) {
    $("ex-datasets").querySelectorAll("input").forEach((el) => {
      el.checked = !s.datasets || s.datasets.indexOf(el.value) >= 0;
    });
    Array.from($("ex-machines").options).forEach((o) => (o.selected = s.machines.indexOf(o.value) >= 0));
    document.querySelectorAll('input[name="ex-sel"]').forEach((el) => (el.checked = el.value === s.sel));
    $("ex-search").value = s.q;
    $("ex-x").value = s.x;
    $("ex-y").value = s.y;
    $("ex-color").value = s.color;
    $("ex-logx").checked = s.logx;
    $("ex-logy").checked = s.logy;
    for (const k of ["xmin", "xmax", "ymin", "ymax"]) $("ex-" + k).value = s[k] === null ? "" : s[k];
  }

  function traces() {
    const d = db.data;
    const x = d[state.x];
    const y = d[state.y];
    const point = (idx) => ({
      x: idx.map((i) => x[i]),
      y: idx.map((i) => y[i]),
      customdata: idx,
      text: idx.map((i) => d.alias[i] + " · slice " + d.slice[i]),
      hovertemplate: "%{text}<br>x %{x:.4g}<br>y %{y:.4g}<extra>%{fullData.name}</extra>",
      type: "scattergl",
      mode: "markers",
    });
    const out = [];
    if (state.color === "machine" || state.color === "dataset") {
      const groups = new Map();
      for (const i of filtered) {
        const key = d[state.color][i];
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(i);
      }
      Array.from(groups.keys())
        .sort()
        .forEach((key, k) => {
          const t = point(groups.get(key));
          t.name = key + " (" + groups.get(key).length + ")";
          t.marker = { size: 5, opacity: 0.75, color: PALETTE[k % PALETTE.length] };
          out.push(t);
        });
    } else {
      const c = d[state.color];
      const withValue = filtered.filter((i) => Number.isFinite(c[i]));
      const without = filtered.filter((i) => !Number.isFinite(c[i]));
      if (without.length) {
        const t = point(without);
        t.name = "no " + state.color + " (" + without.length + ")";
        t.marker = { size: 4, opacity: 0.35, color: "#9e9e9e" };
        out.push(t);
      }
      const t = point(withValue);
      t.name = state.color;
      t.showlegend = false;
      t.marker = {
        size: 5,
        opacity: 0.8,
        color: withValue.map((i) => c[i]),
        colorscale: "Viridis",
        colorbar: { title: { text: axisTitle(state.color), side: "right" }, thickness: 12 },
      };
      out.push(t);
    }
    if (current !== null) {
      out.push({
        x: [x[current]],
        y: [y[current]],
        type: "scattergl",
        mode: "markers",
        name: "shown in panel",
        hoverinfo: "skip",
        showlegend: false,
        marker: { size: 16, color: "rgba(0,0,0,0)", line: { width: 2.5, color: "#d62728" } },
      });
    }
    return out;
  }

  function draw() {
    const t = theme();
    const axis = (key, log) => ({
      title: { text: axisTitle(key) },
      type: log ? "log" : "linear",
      gridcolor: t.grid,
      zeroline: false,
    });
    Plotly.react(
      $("ex-plot"),
      traces(),
      {
        uirevision: [state.x, state.y, state.logx, state.logy].join("|"),
        margin: { l: 60, r: 10, t: 10, b: 50 },
        paper_bgcolor: "rgba(0,0,0,0)",
        plot_bgcolor: "rgba(0,0,0,0)",
        font: { color: t.fg, size: 11 },
        xaxis: axis(state.x, state.logx),
        yaxis: axis(state.y, state.logy),
        legend: { itemsizing: "constant" },
        dragmode: "zoom",
        hovermode: "closest",
      },
      { responsive: true, displaylogo: false, scrollZoom: true }
    );
  }

  function showPanel(i) {
    current = i;
    const d = db.data;
    const info = db.datasets[d.dataset[i]] || {};
    const rows = db.columns
      .map((c) => {
        const v = d[c.key][i];
        return `<dt>${esc(c.label.split(" (")[0])}</dt><dd>${esc(fmt(v))}${Number.isFinite(v) && c.unit ? " " + esc(c.unit) : ""}</dd>`;
      })
      .join("");
    $("ex-panel").innerHTML = `
      <h3>${esc(d.alias[i])}</h3>
      <dl>
        <dt>Dataset</dt><dd>${esc(d.dataset[i])}</dd>
        <dt>Machine</dt><dd>${esc(d.machine[i])}</dd>
        <dt>Time slice</dt><dd>${esc(d.slice[i])}</dd>
        <dt>Selected</dt><dd>${d.selected[i] ? "yes" : "no"} <small>(${esc(info.selection || "-")})</small></dd>
        ${rows}
      </dl>
      <div class="ex-buttons">
        <a class="ex-primary" href="${dashboardUrl(d.uuid[i])}" target="_blank" rel="noopener">Open pulse in SimDB dashboard</a>
        <a href="${apiUrl(d.uuid[i])}" target="_blank" rel="noopener">All metadata (SimDB API, JSON)</a>
        <a href="/data/${encodeURIComponent(d.dataset[i])}.parquet">Whole dataset table (Parquet)</a>
      </div>`;
    draw();
    renderTable();
  }

  function renderTable() {
    const d = db.data;
    const keys = ID_COLUMNS.concat(db.numeric);
    const pages = Math.max(1, Math.ceil(tableRows.length / PAGE_SIZE));
    page = Math.min(page, pages - 1);
    const head = keys
      .map((k) => {
        const c = column(k);
        const arrow = sortKey === k ? (sortDir === "asc" ? " ▲" : " ▼") : "";
        return `<th data-key="${esc(k)}">${esc(k)}${c && c.unit ? ` <small>[${esc(c.unit)}]</small>` : ""}${arrow}</th>`;
      })
      .join("");
    const body = tableRows
      .slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
      .map((i) => {
        const cells = keys
          .map((k) => {
            const num = db.numeric.indexOf(k) >= 0 || k === "slice";
            return `<td${num ? ' class="num"' : ""}>${esc(fmt(d[k][i]))}</td>`;
          })
          .join("");
        return `<tr data-row="${i}"${i === current ? ' class="ex-current"' : ""}>${cells}</tr>`;
      })
      .join("");
    $("ex-table").innerHTML = `<thead><tr>${head}</tr></thead><tbody>${body}</tbody>`;
    $("ex-page").textContent = `page ${page + 1} of ${pages}`;
    $("ex-prev").disabled = page === 0;
    $("ex-next").disabled = page >= pages - 1;
    $("ex-table-title").textContent =
      (lasso ? "Slices selected on the plot: " : "All plotted slices: ") +
      tableRows.length + " rows in " + countPulses(db, tableRows) + " pulses";
    $("ex-clear-sel").hidden = !lasso;
  }

  function update(resetLasso) {
    state = readControls();
    history.replaceState(null, "", "#" + stateToHash(state));
    filtered = filterIndices(db, state);
    if (resetLasso) lasso = null;
    tableRows = sortIndices(db, lasso || filtered, sortKey, sortDir);
    page = 0;
    $("ex-count").textContent =
      filtered.length.toLocaleString() + " time slices in " + countPulses(db, filtered).toLocaleString() + " pulses";
    draw();
    renderTable();
  }

  function wire() {
    const plot = $("ex-plot");
    const onChange = () => update(true);
    document.querySelectorAll(".ex-filters input, .ex-filters select").forEach((el) => {
      el.addEventListener(el.type === "search" || el.type === "number" ? "input" : "change", onChange);
    });
    $("ex-machines-all").addEventListener("click", () => {
      Array.from($("ex-machines").options).forEach((o) => (o.selected = false));
      onChange();
    });
    $("ex-reset").addEventListener("click", () => {
      current = null;
      sortKey = null;
      writeControls(Object.assign({}, DEFAULTS, { machines: [] }));
      onChange();
    });
    $("ex-copy").addEventListener("click", () => {
      navigator.clipboard.writeText(location.href).then(() => ($("ex-copy").textContent = "Link copied"));
      setTimeout(() => ($("ex-copy").textContent = "Copy link to this view"), 2000);
    });
    plot.on("plotly_click", (ev) => {
      const pt = ev && ev.points && ev.points[0];
      if (pt && typeof pt.customdata === "number") showPanel(pt.customdata);
    });
    plot.on("plotly_selected", (ev) => {
      if (!ev || !ev.points || !ev.points.length) return;
      lasso = ev.points.map((p) => p.customdata).filter((v) => typeof v === "number");
      tableRows = sortIndices(db, lasso, sortKey, sortDir);
      page = 0;
      renderTable();
    });
    plot.on("plotly_deselect", () => {
      lasso = null;
      tableRows = sortIndices(db, filtered, sortKey, sortDir);
      renderTable();
    });
    $("ex-clear-sel").addEventListener("click", () => {
      lasso = null;
      draw();
      tableRows = sortIndices(db, filtered, sortKey, sortDir);
      renderTable();
    });
    $("ex-table").addEventListener("click", (ev) => {
      const th = ev.target.closest("th");
      if (th) {
        const key = th.dataset.key;
        sortDir = sortKey === key && sortDir === "asc" ? "desc" : "asc";
        sortKey = key;
        tableRows = sortIndices(db, tableRows, sortKey, sortDir);
        page = 0;
        renderTable();
        return;
      }
      const tr = ev.target.closest("tr[data-row]");
      if (tr) showPanel(Number(tr.dataset.row));
    });
    $("ex-prev").addEventListener("click", () => {
      page -= 1;
      renderTable();
    });
    $("ex-next").addEventListener("click", () => {
      page += 1;
      renderTable();
    });
    $("ex-csv").addEventListener("click", () => {
      const blob = new Blob([csvFor(db, tableRows)], { type: "text/csv" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "itpea_slices.csv";
      a.click();
      URL.revokeObjectURL(a.href);
    });
  }

  fetch(DATA_URL, { credentials: "same-origin" })
    .then((r) => {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json().catch(() => {
        throw new Error("not JSON, probably a login page");
      });
    })
    .catch((err) => {
      $("ex-count").textContent = "Could not load " + DATA_URL + " (" + err.message + "). Reload the page to log in again.";
      throw err;
    })
    .then((doc) => {
      db = prepare(doc);
      buildControls();
      writeControls(hashToState(location.hash, db));
      update(true); // first draw: Plotly adds .on() to the plot element only once it has plotted
      wire();
      const synced = Object.entries(db.datasets)
        .map(([ds, info]) => `${ds} ${info.synced ? info.synced.replace("T", " ") : "?"}`)
        .join(" · ");
      $("ex-foot").textContent =
        `Data: ${db.rows.toLocaleString()} time slices from SimDB, rebuilt nightly (last sync: ${synced}). ` +
        "Values are IMAS summary quantities in the units shown; |Ip|, |B0| and |q95| are absolute values.";
    })
    .catch((err) => {
      if (db) {
        $("ex-count").textContent = "Error in the explorer page: " + err.message;
        console.error(err);
      }
    });
})();
