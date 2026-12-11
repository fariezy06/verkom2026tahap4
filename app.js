const MONTHS = [
  { key: "oktober", label: "Oktober" },
  { key: "november", label: "November" },
  { key: "desember", label: "Desember" }
];

const STORAGE_STATE_KEY = "verkom_pkh_state_v1";
const STORAGE_GAS_KEY = "verkom_pkh_gas_url";
const DEFAULT_GAS_URL = "https://script.google.com/macros/s/AKfycbz9-vanQKVzhWqpRBTsKB-gFEgETEdu59J0NJlDcH83LIoTvwVGgQ8rGaW_QGow8j2K/exec";

let kpmList = [];
let statusMap = {}; // { [nik]: { deceased: bool, deceasedNote: string, files: { oktober: {...}, november: {...}, desember: {...} } } }
let backendMode = "localStorage"; // "localApi" | "gas" | "localStorage"
let gasUrl = localStorage.getItem(STORAGE_GAS_KEY) || DEFAULT_GAS_URL;
let pendingDeceasedNik = null;
let sortField = "kelompok"; // "nama" | "komponen" | "kelompok" | "oktober" | "november" | "desember"
let sortDir = "asc"; // "asc" | "desc"

const el = (id) => document.getElementById(id);

function showToast(msg) {
  const t = el("toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => t.classList.add("hidden"), 3200);
}

function getRecordState(nik) {
  if (!statusMap[nik]) {
    statusMap[nik] = { deceased: false, deceasedNote: "", files: {} };
  }
  return statusMap[nik];
}

function saveLocalState() {
  localStorage.setItem(STORAGE_STATE_KEY, JSON.stringify(statusMap));
}

async function detectBackendAndLoadState() {
  const badge = el("connBadge");
  if (gasUrl) {
    try {
      const res = await fetch(`${gasUrl}?action=status`);
      if (res.ok) {
        const data = await res.json();
        statusMap = data.status || {};
        backendMode = "gas";
        badge.textContent = "Terhubung: Google Drive";
        badge.className = "conn-badge online";
        return;
      }
    } catch (_) {
      // fallback below
    }
  }

  try {
    const res = await fetch("/api/status");
    if (res.ok) {
      const data = await res.json();
      statusMap = data.status || {};
      backendMode = "localApi";
      badge.textContent = "Terhubung: Server Lokal";
      badge.className = "conn-badge online";
      return;
    }
  } catch (_) {
    // fallback to browser storage
  }

  backendMode = "localStorage";
  try {
    statusMap = JSON.parse(localStorage.getItem(STORAGE_STATE_KEY) || "{}");
  } catch (_) {
    statusMap = {};
  }
  badge.textContent = "Mode Pratinjau (Simpan di Browser)";
  badge.className = "conn-badge demo";
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function uploadFileToBackend(kpm, monthKey, file) {
  const base64 = await fileToBase64(file);
  const payload = {
    action: "upload",
    nik: kpm.nik,
    kk: kpm.kk,
    nama: kpm.nama,
    month: monthKey,
    filename: file.name,
    mimeType: file.type || "application/octet-stream",
    size: file.size,
    dataBase64: base64
  };

  if (backendMode === "localApi") {
    const res = await fetch("/api/upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error("Gagal mengunggah ke server lokal");
    return await res.json();
  }

  if (backendMode === "gas") {
    const res = await fetch(gasUrl, {
      method: "POST",
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error("Gagal mengunggah ke Google Drive");
    return await res.json();
  }

  // localStorage fallback (metadata only so browser quota stays safe)
  return {
    ok: true,
    fileInfo: {
      filename: file.name,
      size: file.size,
      uploadedAt: new Date().toISOString()
    }
  };
}

async function toggleDeceasedBackend(kpm, deceased, note) {
  const payload = {
    action: "setDeceased",
    nik: kpm.nik,
    nama: kpm.nama,
    deceased,
    note
  };

  if (backendMode === "localApi") {
    const res = await fetch("/api/deceased", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error("Gagal menyimpan status meninggal");
    return await res.json();
  }

  if (backendMode === "gas") {
    const res = await fetch(gasUrl, {
      method: "POST",
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error("Gagal menyimpan status ke Google Drive");
    return await res.json();
  }

  return { ok: true };
}

function componentBadgesHtml(komponen) {
  return komponen
    .map((k) => {
      const cls =
        k === "LANSIA"
          ? "badge-lansia"
          : k === "AUD"
          ? "badge-aud"
          : "badge-disabilitas";
      return `<span class="badge ${cls}">${k}</span>`;
    })
    .join("");
}

function formatBytes(bytes) {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function renderSearchResults(matches, query) {
  const container = el("kpmResults");
  const summary = el("searchSummary");

  if (!query) {
    summary.classList.add("hidden");
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">🔍</div>
        <p>Ketik <strong>No. KK</strong> atau <strong>NIK</strong> di atas untuk mulai mengirim berkas atau menandai status KPM.</p>
      </div>`;
    return;
  }

  if (matches.length === 0) {
    summary.classList.add("hidden");
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">😕</div>
        <p>Data dengan KK / NIK / Nama <strong>"${escapeHtml(query)}"</strong> tidak ditemukan di daftar BNBA VERKOM.</p>
      </div>`;
    return;
  }

  const uniqueKks = new Set(matches.map((m) => m.kk));
  summary.classList.remove("hidden");
  if (uniqueKks.size === 1 && matches.length > 1) {
    summary.textContent = `Ditemukan ${matches.length} anggota dalam KK ${matches[0].kk} yang perlu verifikasi komitmen.`;
  } else {
    summary.textContent = `Menampilkan ${matches.length} data KPM sesuai pencarian.`;
  }

  container.innerHTML = matches.map((kpm) => renderKpmCard(kpm)).join("");
  bindKpmCardEvents(matches);
}

function renderKpmCard(kpm) {
  const st = getRecordState(kpm.nik);
  const isDead = Boolean(st.deceased);

  const monthsHtml = MONTHS.map((m) => {
    const file = st.files?.[m.key];
    const uploaded = Boolean(file);
    const pillClass = isDead ? "dead" : uploaded ? "ok" : "pending";
    const pillText = isDead ? "Bebas" : uploaded ? "Sudah Kirim" : "Belum Kirim";
    const fileText = isDead
      ? "Tidak wajib upload (Meninggal)"
      : uploaded
      ? `${escapeHtml(file.filename)} (${formatBytes(file.size)})`
      : "Belum ada berkas";

    return `
      <div class="month-box ${uploaded ? "uploaded" : ""} ${isDead ? "disabled" : ""}">
        <div class="month-top">
          <span class="month-title">${m.label}</span>
          <span class="status-pill ${pillClass}">${pillText}</span>
        </div>
        <div class="file-info">${fileText}</div>
        <label class="upload-label">
          <span>${uploaded ? "🔄 Ganti Berkas" : "📤 Pilih / Foto Berkas"}</span>
          <input type="file" accept="image/*,.pdf" data-nik="${kpm.nik}" data-month="${m.key}" ${isDead ? "disabled" : ""} />
        </label>
      </div>`;
  }).join("");

  return `
    <article class="kpm-card ${isDead ? "is-deceased" : ""}" data-nik-card="${kpm.nik}">
      <div class="kpm-header">
        <div>
          <h3 class="kpm-name">${escapeHtml(kpm.nama)}</h3>
          <div class="kpm-meta">
            NIK: <strong>${escapeHtml(kpm.nik)}</strong> • KK: <strong>${escapeHtml(kpm.kk)}</strong> • Usia: ${escapeHtml(String(kpm.usia))} th
          </div>
          <div class="kpm-meta">
            Kelompok: <strong>${escapeHtml(kpm.kelompok || "-")}</strong> • ${escapeHtml(kpm.desa)} — ${escapeHtml(kpm.dusun)} (RT ${escapeHtml(kpm.rt)} / RW ${escapeHtml(kpm.rw)})
          </div>
          <div class="badges">
            ${componentBadgesHtml(kpm.komponen)}
            ${isDead ? `<span class="badge badge-dead">Meninggal${st.deceasedNote ? `: ${escapeHtml(st.deceasedNote)}` : ""}</span>` : ""}
          </div>
        </div>
        <div>
          <button
            type="button"
            class="btn btn-sm ${isDead ? "btn-ghost" : "btn-danger"}"
            data-toggle-deceased="${kpm.nik}"
          >
            ${isDead ? "↩️ Batalkan Status Meninggal" : "🕊️ Tandai Meninggal"}
          </button>
        </div>
      </div>
      <div class="months-grid">${monthsHtml}</div>
    </article>`;
}

function bindKpmCardEvents(matches) {
  const byNik = Object.fromEntries(matches.map((m) => [m.nik, m]));

  document.querySelectorAll('input[type="file"][data-nik]').forEach((input) => {
    input.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const nik = e.target.dataset.nik;
      const month = e.target.dataset.month;
      const kpm = byNik[nik];
      if (!kpm) return;

      const labelSpan = e.target.parentElement.querySelector("span");
      const oldText = labelSpan.textContent;
      labelSpan.textContent = "⏳ Mengunggah...";

      try {
        const res = await uploadFileToBackend(kpm, month, file);
        const st = getRecordState(nik);
        st.files[month] = res.fileInfo || {
          filename: file.name,
          size: file.size,
          uploadedAt: new Date().toISOString()
        };
        saveLocalState();
        showToast(`Berkas ${month} untuk ${kpm.nama} berhasil disimpan.`);
        runCurrentSearch();
        renderMonitor();
      } catch (err) {
        labelSpan.textContent = oldText;
        showToast(err.message || "Gagal mengunggah berkas.");
      }
    });
  });

  document.querySelectorAll("[data-toggle-deceased]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const nik = btn.dataset.toggleDeceased;
      const kpm = byNik[nik];
      const st = getRecordState(nik);
      if (st.deceased) {
        try {
          await toggleDeceasedBackend(kpm, false, "");
          st.deceased = false;
          st.deceasedNote = "";
          saveLocalState();
          showToast(`Status meninggal untuk ${kpm.nama} dibatalkan.`);
          runCurrentSearch();
          renderMonitor();
        } catch (err) {
          showToast(err.message);
        }
      } else {
        pendingDeceasedNik = nik;
        el("deceasedModalTitle").textContent = `Tandai Meninggal: ${kpm.nama}`;
        el("deceasedModalDesc").textContent = `NIK ${kpm.nik} akan ditandai meninggal sehingga tidak wajib mengunggah berkas verifikasi komitmen.`;
        el("deceasedNote").value = "";
        el("deceasedModal").classList.remove("hidden");
      }
    });
  });
}

function runCurrentSearch() {
  const q = el("searchInput").value.trim();
  if (!q) {
    renderSearchResults([], "");
    return;
  }
  const qLower = q.toLowerCase();
  const exactKk = kpmList.filter((k) => k.kk === q);
  if (exactKk.length > 0) {
    renderSearchResults(exactKk, q);
    return;
  }
  const matches = kpmList.filter(
    (k) =>
      k.nik.includes(q) ||
      k.kk.includes(q) ||
      k.nama.toLowerCase().includes(qLower)
  );
  renderSearchResults(matches, q);
}

function getKpmCompletionStatus(nik) {
  const st = getRecordState(nik);
  if (st.deceased) return "meninggal";
  const count = MONTHS.filter((m) => Boolean(st.files?.[m.key])).length;
  if (count === 3) return "lengkap";
  if (count === 0) return "belum_sama_sekali";
  return "sebagian";
}

function populateFilters() {
  const kelompoks = [...new Set(kpmList.map((k) => k.kelompok).filter(Boolean))].sort();
  const kelSelect = el("filterKelompok");
  kelompoks.forEach((kel) => {
    const opt = document.createElement("option");
    opt.value = kel;
    opt.textContent = kel;
    kelSelect.appendChild(opt);
  });
}

function monthSortRank(nik, monthKey) {
  const st = getRecordState(nik);
  if (st.deceased) return 2;
  return st.files?.[monthKey] ? 1 : 0; // 0 = belum kirim, 1 = sudah kirim, 2 = meninggal
}

function getFilteredMonitorList() {
  const kelompok = el("filterKelompok").value;
  const komp = el("filterKomponen").value;
  const status = el("filterStatus").value;
  const text = el("filterText").value.trim().toLowerCase();

  const filtered = kpmList.filter((k) => {
    if (kelompok && k.kelompok !== kelompok) return false;
    if (komp && !k.komponen.includes(komp)) return false;
    if (status && getKpmCompletionStatus(k.nik) !== status) return false;
    if (
      text &&
      !k.nama.toLowerCase().includes(text) &&
      !k.nik.includes(text) &&
      !k.kk.includes(text) &&
      !(k.kelompok || "").toLowerCase().includes(text)
    ) {
      return false;
    }
    return true;
  });

  const dir = sortDir === "asc" ? 1 : -1;
  filtered.sort((a, b) => {
    let cmp = 0;
    if (sortField === "kelompok") {
      cmp = (a.kelompok || "").localeCompare(b.kelompok || "", "id");
    } else if (sortField === "nama") {
      cmp = a.nama.localeCompare(b.nama, "id");
    } else if (sortField === "komponen") {
      cmp = a.komponen.join(", ").localeCompare(b.komponen.join(", "), "id");
    } else if (sortField === "oktober" || sortField === "november" || sortField === "desember") {
      cmp = monthSortRank(a.nik, sortField) - monthSortRank(b.nik, sortField);
    }
    if (cmp !== 0) return cmp * dir;
    return a.nama.localeCompare(b.nama, "id");
  });

  return filtered;
}

function updateSortHeadersUi() {
  document.querySelectorAll("th.sortable[data-sort]").forEach((th) => {
    const field = th.dataset.sort;
    const arrow = th.querySelector(".sort-arrow");
    if (field === sortField) {
      th.classList.add("active-sort");
      if (arrow) arrow.textContent = sortDir === "asc" ? "▲" : "▼";
    } else {
      th.classList.remove("active-sort");
      if (arrow) arrow.textContent = "⇅";
    }
  });
}

function renderMonitor() {
  let complete = 0;
  let pending = 0;
  let deceased = 0;

  kpmList.forEach((k) => {
    const st = getKpmCompletionStatus(k.nik);
    if (st === "meninggal") deceased++;
    else if (st === "lengkap") complete++;
    else pending++;
  });

  el("statTotal").textContent = kpmList.length;
  el("statComplete").textContent = complete;
  el("statPending").textContent = pending;
  el("statDeceased").textContent = deceased;

  const filtered = getFilteredMonitorList();
  el("tableCount").textContent = `Menampilkan ${filtered.length} dari ${kpmList.length} data`;

  const tbody = el("monitorTbody");
  tbody.innerHTML = filtered
    .map((k, idx) => {
      const st = getRecordState(k.nik);
      const isDead = Boolean(st.deceased);

      const monthCell = (mKey) => {
        if (isDead) return `<td class="cell-center icon-dead" title="Meninggal">—</td>`;
        if (st.files?.[mKey]) return `<td class="cell-center icon-ok" title="Sudah kirim">✓</td>`;
        return `<td class="cell-center icon-no" title="Belum kirim">✕</td>`;
      };

      return `
        <tr>
          <td>${idx + 1}</td>
          <td>
            <strong>${escapeHtml(k.nama)}</strong><br/>
            <small>NIK: ${escapeHtml(k.nik)}<br/>KK: ${escapeHtml(k.kk)}</small>
          </td>
          <td>${componentBadgesHtml(k.komponen)} ${isDead ? '<span class="badge badge-dead">Meninggal</span>' : ""}</td>
          <td><small><strong>${escapeHtml(k.kelompok || "-")}</strong><br/>${escapeHtml(k.desa)} • ${escapeHtml(k.dusun)} RT ${escapeHtml(k.rt)}/${escapeHtml(k.rw)}</small></td>
          ${monthCell("oktober")}
          ${monthCell("november")}
          ${monthCell("desember")}
          <td>
            <button type="button" class="btn btn-sm btn-ghost" data-open-nik="${k.nik}">Buka</button>
          </td>
        </tr>`;
    })
    .join("");

  tbody.querySelectorAll("[data-open-nik]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nik = btn.dataset.openNik;
      switchTab("upload");
      el("searchInput").value = nik;
      runCurrentSearch();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  });
}

function exportCsv() {
  const rows = [
    [
      "no_kk",
      "nik",
      "nama",
      "komponen",
      "kelompok",
      "desa",
      "dusun",
      "rt",
      "rw",
      "status_meninggal",
      "catatan_meninggal",
      "file_oktober",
      "file_november",
      "file_desember"
    ]
  ];

  getFilteredMonitorList().forEach((k) => {
    const st = getRecordState(k.nik);
    rows.push([
      `="${k.kk}"`,
      `="${k.nik}"`,
      k.nama,
      k.komponen.join(", "),
      k.kelompok || "",
      k.desa,
      k.dusun,
      k.rt,
      k.rw,
      st.deceased ? "MENINGGAL" : "AKTIF",
      st.deceasedNote || "",
      st.files?.oktober?.filename || "",
      st.files?.november?.filename || "",
      st.files?.desember?.filename || ""
    ]);
  });

  const csv = rows
    .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","))
    .join("\r\n");

  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `rekap_verkom_pkh_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
}

function pdfEscape(str) {
  return String(str || "")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function buildSimplePdf(title, subtitle1, subtitle2, rows) {
  const pageW = 595.28; // A4 portrait
  const pageH = 841.89;
  const margin = 32;
  const lineH = 14;
  const cols = [
    { label: "No", x: margin, w: 24 },
    { label: "Nama / NIK", x: margin + 26, w: 175 },
    { label: "Kelompok", x: margin + 205, w: 105 },
    { label: "Komponen", x: margin + 314, w: 95 },
    { label: "Okt", x: margin + 415, w: 36 },
    { label: "Nov", x: margin + 455, w: 36 },
    { label: "Des", x: margin + 495, w: 36 }
  ];

  const pages = [];
  let cmds = [];
  let y = pageH - 42;

  const drawHeader = (isFirst) => {
    if (isFirst) {
      cmds.push(`BT /F2 12 Tf ${margin} ${y} Td (${pdfEscape(title)}) Tj ET`);
      y -= 16;
      cmds.push(`BT /F1 8.5 Tf ${margin} ${y} Td (${pdfEscape(subtitle1)}) Tj ET`);
      y -= 12;
      cmds.push(`BT /F1 8.5 Tf ${margin} ${y} Td (${pdfEscape(subtitle2)}) Tj ET`);
      y -= 14;
    }
    cmds.push(`0.85 w ${margin} ${y + 10} m ${pageW - margin} ${y + 10} l S`);
    cols.forEach((c) => {
      cmds.push(`BT /F2 8 Tf ${c.x} ${y} Td (${pdfEscape(c.label)}) Tj ET`);
    });
    y -= 6;
    cmds.push(`0.5 w ${margin} ${y} m ${pageW - margin} ${y} l S`);
    y -= 12;
  };

  drawHeader(true);

  rows.forEach((r) => {
    if (y < 46) {
      pages.push(cmds.join("\n"));
      cmds = [];
      y = pageH - 42;
      drawHeader(false);
    }
    const vals = [
      String(r.no),
      `${r.nama.slice(0, 26)} (${r.nik})`.slice(0, 44),
      r.kelompok.slice(0, 20),
      r.komponen.slice(0, 18),
      r.okt,
      r.nov,
      r.des
    ];
    vals.forEach((v, i) => {
      cmds.push(`BT /F1 7.5 Tf ${cols[i].x} ${y} Td (${pdfEscape(v)}) Tj ET`);
    });
    y -= lineH;
  });

  pages.push(cmds.join("\n"));

  // Assemble PDF 1.4 objects
  const objects = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length;
  };

  const catalogId = addObj("");
  const pagesId = addObj("");
  const font1Id = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const font2Id = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>");

  const pageIds = [];
  pages.forEach((streamText) => {
    const contentId = addObj(`<< /Length ${streamText.length} >>\nstream\n${streamText}\nendstream`);
    const pId = addObj(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /Font << /F1 ${font1Id} 0 R /F2 ${font2Id} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pId);
  });

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;

  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((obj, idx) => {
    offsets.push(pdf.length);
    pdf += `${idx + 1} 0 obj\n${obj}\nendobj\n`;
  });

  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

  return new Blob([pdf], { type: "application/pdf" });
}

function exportPdf() {
  const filtered = getFilteredMonitorList();
  const kelompok = el("filterKelompok").value || "Semua Kelompok";
  const komp = el("filterKomponen").value || "Semua Komponen";
  const statusSelect = el("filterStatus");
  const statusLabel = statusSelect.options[statusSelect.selectedIndex]?.text || "Semua Status";

  let complete = 0;
  let pending = 0;
  let deceased = 0;
  const rows = filtered.map((k, idx) => {
    const st = getRecordState(k.nik);
    const isDead = Boolean(st.deceased);
    const comp = getKpmCompletionStatus(k.nik);
    if (comp === "meninggal") deceased++;
    else if (comp === "lengkap") complete++;
    else pending++;

    const mark = (mKey) => (isDead ? "MNG" : st.files?.[mKey] ? "OK" : "-");
    return {
      no: idx + 1,
      nama: k.nama,
      nik: k.nik,
      kelompok: k.kelompok || "-",
      komponen: k.komponen.join(", "),
      okt: mark("oktober"),
      nov: mark("november"),
      des: mark("desember")
    };
  });

  const nowStr = new Date().toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });
  const blob = buildSimplePdf(
    "REKAP BERKAS VERKOM PKH UMBULSARI",
    `Filter: ${kelompok} | Komponen: ${komp} | Status: ${statusLabel}`,
    `Total: ${filtered.length} | Lengkap: ${complete} | Belum/Sebagian: ${pending} | Meninggal: ${deceased} | ${nowStr}`,
    rows
  );

  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `rekap_verkom_pkh_${new Date().toISOString().slice(0, 10)}.pdf`;
  a.click();
  showToast("File PDF rekap berhasil diunduh.");
}

function switchTab(tabName) {
  document.querySelectorAll(".tab-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tabName);
  });
  document.querySelectorAll(".tab-panel").forEach((p) => {
    p.classList.toggle("active", p.id === `tab-${tabName}`);
  });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function init() {
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  el("searchForm").addEventListener("submit", (e) => {
    e.preventDefault();
    runCurrentSearch();
  });

  el("btnClearSearch").addEventListener("click", () => {
    el("searchInput").value = "";
    runCurrentSearch();
  });

  ["filterKelompok", "filterKomponen", "filterStatus"].forEach((id) => {
    el(id).addEventListener("change", renderMonitor);
  });
  document.querySelectorAll("th.sortable[data-sort]").forEach((th) => {
    th.addEventListener("click", () => {
      const field = th.dataset.sort;
      if (sortField === field) {
        sortDir = sortDir === "asc" ? "desc" : "asc";
      } else {
        sortField = field;
        sortDir = "asc";
      }
      updateSortHeadersUi();
      renderMonitor();
    });
  });
  el("filterText").addEventListener("input", renderMonitor);
  el("btnExportCsv").addEventListener("click", exportCsv);
  el("btnExportPdf").addEventListener("click", exportPdf);

  // Settings Modal
  el("btnSettings").addEventListener("click", () => {
    el("gasUrlInput").value = gasUrl;
    el("settingsModal").classList.remove("hidden");
  });
  el("closeSettings").addEventListener("click", () => el("settingsModal").classList.add("hidden"));
  el("saveGasUrl").addEventListener("click", async () => {
    gasUrl = el("gasUrlInput").value.trim();
    localStorage.setItem(STORAGE_GAS_KEY, gasUrl);
    el("settingsModal").classList.add("hidden");
    await detectBackendAndLoadState();
    runCurrentSearch();
    renderMonitor();
    showToast("Koneksi diperbarui.");
  });
  el("resetGasUrl").addEventListener("click", async () => {
    gasUrl = DEFAULT_GAS_URL;
    localStorage.removeItem(STORAGE_GAS_KEY);
    el("gasUrlInput").value = DEFAULT_GAS_URL;
    el("settingsModal").classList.add("hidden");
    await detectBackendAndLoadState();
    runCurrentSearch();
    renderMonitor();
  });

  // Deceased Modal
  const closeDeceasedModal = () => {
    pendingDeceasedNik = null;
    el("deceasedModal").classList.add("hidden");
  };
  el("closeDeceased").addEventListener("click", closeDeceasedModal);
  el("cancelDeceased").addEventListener("click", closeDeceasedModal);
  el("confirmDeceased").addEventListener("click", async () => {
    if (!pendingDeceasedNik) return;
    const kpm = kpmList.find((k) => k.nik === pendingDeceasedNik);
    if (!kpm) return;
    const note = el("deceasedNote").value.trim();
    try {
      await toggleDeceasedBackend(kpm, true, note);
      const st = getRecordState(kpm.nik);
      st.deceased = true;
      st.deceasedNote = note;
      saveLocalState();
      closeDeceasedModal();
      showToast(`${kpm.nama} ditandai meninggal (tidak wajib upload).`);
      runCurrentSearch();
      renderMonitor();
    } catch (err) {
      showToast(err.message);
    }
  });

  const res = await fetch("data/kpm.json");
  kpmList = await res.json();
  await detectBackendAndLoadState();
  populateFilters();
  renderMonitor();
}

init();
