#!/usr/bin/env python3
"""
build_site.py — Static site data generator for CS 290Q QEMU Course.

Uses Python 3 standard library only. Reads README.md and lectures/lecture-*.md
and outputs web/course-data.js so index.html works seamlessly via file:// (zero CORS)
as well as via python3 -m http.server.
"""

from __future__ import annotations

import html
import json
import os
import re
from datetime import datetime
from pathlib import Path
from typing import Any

COURSE_ROOT = Path(__file__).resolve().parent
LECTURES_DIR = COURSE_ROOT / "lectures"
OUT_JS = COURSE_ROOT / "web" / "course-data.js"
QEMU_REPO = os.environ.get("QEMU_REPO", "").strip().rstrip("/")
QEMU_UPSTREAM_RE = re.compile(
    r"^https://gitlab\.com/qemu-project/qemu/-/(blob|tree)/master/([^#]+)(?:#L(\d+)(?:-L?(\d+))?)?$"
)


def slugify(text: str, used: set[str]) -> str:
    clean = re.sub(r"`([^`]*)`", r"\1", text)
    clean = re.sub(r"<[^>]+>", "", clean)
    clean = clean.strip().lower()
    clean = re.sub(r"[^\w\u4e00-\u9fff]+", "-", clean).strip("-")
    if not clean:
        clean = "section"
    base = clean
    idx = 2
    while clean in used:
        clean = f"{base}-{idx}"
        idx += 1
    used.add(clean)
    return clean


def strip_md_inline(text: str) -> str:
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"`([^`]*)`", r"\1", text)
    text = re.sub(r"\*\*([^*]+)\*\*", r"\1", text)
    text = re.sub(r"\*([^*]+)\*", r"\1", text)
    text = re.sub(r"<[^>]+>", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def format_source_link(label_html: str, url: str) -> str:
    """Emit upstream QEMU GitLab link with data attributes for optional local VS Code deep-linking."""
    m = QEMU_UPSTREAM_RE.match(url)
    if m:
        kind, rel_path, line_start, _line_end = m.groups()
        rel_path = rel_path.rstrip("/")
        line_val = line_start or ""
        copy_val = f"{rel_path}:{line_val}" if line_val else rel_path
        href = url
        title = f"View on upstream QEMU GitLab: {copy_val}"
        if QEMU_REPO:
            href = f"vscode://file{QEMU_REPO}/{rel_path}" + (f":{line_val}" if line_val else "")
            copy_val = f"{QEMU_REPO}/{rel_path}" + (f":{line_val}" if line_val else "")
            title = f"Open in VS Code: {copy_val}"
        return (
            f'<span class="src-chip">'
            f'<a class="src-link" href="{html.escape(href)}" target="_blank" rel="noopener noreferrer" '
            f'data-qemu-rel="{html.escape(rel_path)}" data-qemu-kind="{html.escape(kind)}" '
            f'data-qemu-line="{html.escape(line_val)}" data-qemu-upstream="{html.escape(url)}" '
            f'title="{html.escape(title)}">'
            f'<span class="src-icon" aria-hidden="true">↗</span>{label_html}</a>'
            f'<button class="src-copy" type="button" data-copy-text="{html.escape(copy_val)}" '
            f'data-qemu-rel="{html.escape(rel_path)}" data-qemu-line="{html.escape(line_val)}" '
            f'title="Copy path: {html.escape(copy_val)}" aria-label="Copy path">⧉</button>'
            f"</span>"
        )
    return (
        f'<a class="ext-link" href="{html.escape(url)}" target="_blank" '
        f'rel="noopener noreferrer">{label_html}</a>'
    )


def render_inline(raw: str) -> str:
    """Render inline Markdown safely, protecting code spans and links first."""
    placeholders: list[str] = []

    def stash(html_frag: str) -> str:
        idx = len(placeholders)
        placeholders.append(html_frag)
        return f"\x00PH{idx}\x00"

    # 1) Protect inline code spans `...`
    def repl_code(m: re.Match[str]) -> str:
        return stash(f"<code>{html.escape(m.group(1))}</code>")

    text = re.sub(r"`([^`]+)`", repl_code, raw)

    # 2) Protect <br> / <br/>
    text = re.sub(r"<br\s*/?>", lambda _: stash("<br>"), text, flags=re.IGNORECASE)

    # 3) Protect links [label](url) (label may contain stashed code spans)
    def repl_link(m: re.Match[str]) -> str:
        lbl = m.group(1)
        url = m.group(2).strip()
        # Allow bold/italic inside link label after escaping plain parts
        lbl_esc = html.escape(lbl)
        lbl_esc = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", lbl_esc)
        lbl_esc = re.sub(r"(?<!\*)\*([^*]+)\*(?!\*)", r"<em>\1</em>", lbl_esc)
        return stash(format_source_link(lbl_esc, url))

    text = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", repl_link, text)

    # 4) Escape remaining text
    text = html.escape(text)

    # 5) Bold & italic
    text = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", text)
    text = re.sub(r"(?<!\*)\*([^*\n]+)\*(?!\*)", r"<em>\1</em>", text)

    # 6) Restore placeholders (multiple passes for nested link labels containing code)
    for _ in range(3):
        if "\x00PH" not in text:
            break
        text = re.sub(r"\x00PH(\d+)\x00", lambda m: placeholders[int(m.group(1))], text)

    return text


def split_table_row(line: str) -> list[str]:
    s = line.strip()
    if s.startswith("|"):
        s = s[1:]
    if s.endswith("|"):
        s = s[:-1]
    return [cell.strip() for cell in s.split("|")]


def is_table_sep(line: str) -> bool:
    cells = split_table_row(line)
    if not cells:
        return False
    return all(bool(re.match(r"^:?-{2,}:?$", c)) for c in cells)


def parse_alignments(sep_line: str) -> list[str]:
    aligns = []
    for c in split_table_row(sep_line):
        if c.startswith(":") and c.endswith(":"):
            aligns.append("center")
        elif c.endswith(":"):
            aligns.append("right")
        else:
            aligns.append("left")
    return aligns


def md_to_html(
    md_text: str,
    used_slugs: set[str] | None = None,
    toc: list[dict[str, Any]] | None = None,
    collect_headings: bool = True,
) -> str:
    if used_slugs is None:
        used_slugs = set()

    lines = md_text.splitlines()
    n = len(lines)
    i = 0
    out: list[str] = []

    def parse_list(start: int, base_indent: int, ordered: bool) -> tuple[str, int]:
        tag = "ol" if ordered else "ul"
        items: list[str] = []
        idx = start
        pattern_ol = re.compile(r"^(\s*)\d+\.\s+(.*)$")
        pattern_ul = re.compile(r"^(\s*)[-*]\s+(.*)$")
        pat = pattern_ol if ordered else pattern_ul

        while idx < n:
            line = lines[idx]
            if not line.strip():
                # Peek ahead: if next non-empty line is a list item at same/deeper indent, continue
                j = idx + 1
                while j < n and not lines[j].strip():
                    j += 1
                if j < n:
                    m_next = re.match(r"^(\s*)(?:[-*]|\d+\.)\s+", lines[j])
                    if m_next and len(m_next.group(1)) >= base_indent:
                        # Only break if same indent and list type changes
                        if len(m_next.group(1)) == base_indent:
                            same_type = bool(pat.match(lines[j]))
                            if not same_type:
                                break
                        idx = j
                        continue
                break

            m = pat.match(line)
            if not m or len(m.group(1)) != base_indent:
                break

            item_parts = [render_inline(m.group(2).strip())]
            idx += 1

            # Consume continuation lines or nested lists/code blocks
            while idx < n:
                nxt = lines[idx]
                if not nxt.strip():
                    j = idx + 1
                    while j < n and not lines[j].strip():
                        j += 1
                    if j < n:
                        nxt_indent = len(lines[j]) - len(lines[j].lstrip(" "))
                        if nxt_indent > base_indent:
                            idx = j
                            continue
                    break

                nxt_indent = len(nxt) - len(nxt.lstrip(" "))
                # Check fenced code block indented inside list
                fence_m = re.match(r"^(\s*)```(\w*)\s*$", nxt)
                if fence_m and nxt_indent > base_indent:
                    lang = fence_m.group(2).lower()
                    code_lines = []
                    idx += 1
                    while idx < n and not re.match(r"^\s*```\s*$", lines[idx]):
                        cl = lines[idx]
                        code_lines.append(cl[nxt_indent:] if len(cl) >= nxt_indent else cl)
                        idx += 1
                    if idx < n:
                        idx += 1
                    item_parts.append(render_code_block("\n".join(code_lines), lang))
                    continue

                # Check nested list
                m_sub_ul = pattern_ul.match(nxt)
                m_sub_ol = pattern_ol.match(nxt)
                if m_sub_ul and len(m_sub_ul.group(1)) > base_indent:
                    sub_html, idx = parse_list(idx, len(m_sub_ul.group(1)), False)
                    item_parts.append(sub_html)
                    continue
                if m_sub_ol and len(m_sub_ol.group(1)) > base_indent:
                    sub_html, idx = parse_list(idx, len(m_sub_ol.group(1)), True)
                    item_parts.append(sub_html)
                    continue

                # Same-level list item -> next sibling
                if (m_sub_ul and len(m_sub_ul.group(1)) == base_indent) or (
                    m_sub_ol and len(m_sub_ol.group(1)) == base_indent
                ):
                    break

                # Structural break at root level
                if nxt_indent <= base_indent and re.match(r"^(#{1,4}\s|```|---$|\||>|<details)", nxt.lstrip()):
                    break

                # Indented continuation text
                if nxt_indent > base_indent or (
                    nxt_indent == base_indent and not re.match(r"^(#{1,4}\s|```|---$|\||>|<details)", nxt.lstrip())
                ):
                    if nxt_indent == 0 and re.match(r"^(#{1,4}\s|```|---$|\||>|<details)", nxt):
                        break
                    item_parts.append(" " + render_inline(nxt.strip()))
                    idx += 1
                else:
                    break

            items.append(f"<li>{''.join(item_parts)}</li>")

        return f"<{tag}>{''.join(items)}</{tag}>", idx

    while i < n:
        line = lines[i]
        stripped = line.strip()

        if not stripped:
            i += 1
            continue

        # 1) Fenced code block (must run before heading parsing so #ifdef stays code)
        fence = re.match(r"^```(\w*)\s*$", stripped)
        if fence:
            lang = fence.group(1).lower()
            code_lines: list[str] = []
            i += 1
            while i < n and not re.match(r"^```\s*$", lines[i].strip()):
                code_lines.append(lines[i])
                i += 1
            if i < n:
                i += 1
            out.append(render_code_block("\n".join(code_lines), lang))
            continue

        # 2) <details>...</details>
        if stripped.startswith("<details"):
            details_lines = [line]
            i += 1
            while i < n and "</details>" not in lines[i]:
                details_lines.append(lines[i])
                i += 1
            if i < n:
                details_lines.append(lines[i])
                i += 1
            block = "\n".join(details_lines)
            sum_m = re.search(r"<summary[^>]*>(.*?)</summary>", block, flags=re.DOTALL | re.IGNORECASE)
            summary_txt = sum_m.group(1).strip() if sum_m else "Show details"
            inner = re.sub(r"^<details[^>]*>\s*", "", block, flags=re.IGNORECASE)
            inner = re.sub(r"\s*</details>\s*$", "", inner, flags=re.IGNORECASE)
            if sum_m:
                inner = re.sub(r"<summary[^>]*>.*?</summary>", "", inner, count=1, flags=re.DOTALL | re.IGNORECASE)
            inner_html = md_to_html(inner.strip(), used_slugs=used_slugs, toc=None, collect_headings=False)
            out.append(
                f'<details class="md-details"><summary>{render_inline(summary_txt)}</summary>'
                f'<div class="md-details-body">{inner_html}</div></details>'
            )
            continue

        # 3) Horizontal rule
        if re.match(r"^-{3,}$", stripped) or re.match(r"^\*{3,}$", stripped):
            out.append("<hr>")
            i += 1
            continue

        # 4) Headings
        hm = re.match(r"^(#{1,4})\s+(.*)$", line)
        if hm:
            level = len(hm.group(1))
            raw_title = hm.group(2).strip()
            hid = slugify(raw_title, used_slugs)
            if collect_headings and toc is not None and level in (2, 3):
                toc.append({"id": hid, "level": level, "text": strip_md_inline(raw_title)})
            out.append(
                f'<h{level} id="{hid}" data-heading-raw="{html.escape(strip_md_inline(raw_title))}">'
                f'{render_inline(raw_title)}'
                f'<a class="anchor-link" href="#{hid}" aria-label="Section link">#</a>'
                f"</h{level}>"
            )
            i += 1
            continue

        # 5) Blockquote
        if stripped.startswith(">"):
            bq_lines: list[str] = []
            while i < n and lines[i].lstrip().startswith(">"):
                content = re.sub(r"^\s*>\s?", "", lines[i])
                bq_lines.append(content)
                i += 1
            bq_html = md_to_html("\n".join(bq_lines), used_slugs=used_slugs, toc=None, collect_headings=False)
            out.append(f'<blockquote class="callout">{bq_html}</blockquote>')
            continue

        # 6) Table
        if "|" in line and i + 1 < n and is_table_sep(lines[i + 1]):
            headers = split_table_row(line)
            aligns = parse_alignments(lines[i + 1])
            i += 2
            rows: list[list[str]] = []
            while i < n and lines[i].strip() and "|" in lines[i]:
                rows.append(split_table_row(lines[i]))
                i += 1
            thead = "".join(
                f'<th style="text-align:{aligns[c] if c < len(aligns) else "left"}">{render_inline(h)}</th>'
                for c, h in enumerate(headers)
            )
            tbody_rows = []
            for r in rows:
                tds = "".join(
                    f'<td style="text-align:{aligns[c] if c < len(aligns) else "left"}">{render_inline(r[c] if c < len(r) else "")}</td>'
                    for c in range(len(headers))
                )
                tbody_rows.append(f"<tr>{tds}</tr>")
            out.append(
                f'<div class="table-wrap"><table><thead><tr>{thead}</tr></thead>'
                f'<tbody>{"".join(tbody_rows)}</tbody></table></div>'
            )
            continue

        # 7) Lists
        m_ul = re.match(r"^(\s*)[-*]\s+", line)
        if m_ul:
            lst_html, i = parse_list(i, len(m_ul.group(1)), False)
            out.append(lst_html)
            continue
        m_ol = re.match(r"^(\s*)\d+\.\s+", line)
        if m_ol:
            lst_html, i = parse_list(i, len(m_ol.group(1)), True)
            out.append(lst_html)
            continue

        # 8) Paragraph
        para_lines = [line.strip()]
        i += 1
        while i < n:
            nxt = lines[i]
            ns = nxt.strip()
            if not ns:
                break
            if (
                re.match(r"^(#{1,4}\s|```|-{3,}$|\*{3,}$|>|<details)", ns)
                or re.match(r"^[-*]\s+", ns)
                or re.match(r"^\d+\.\s+", ns)
                or ("|" in nxt and i + 1 < n and is_table_sep(lines[i + 1]))
            ):
                break
            para_lines.append(ns)
            i += 1
        out.append(f"<p>{render_inline(' '.join(para_lines))}</p>")

    return "\n".join(out)


def render_code_block(code: str, lang: str) -> str:
    if lang == "mermaid":
        escaped = html.escape(code)
        return (
            '<div class="mermaid-wrap">'
            '<div class="mermaid-badge">Diagram (Mermaid)</div>'
            f'<div class="mermaid">{escaped}</div>'
            f'<pre class="mermaid-source"><code>{escaped}</code></pre>'
            "</div>"
        )
    lang_label = lang.upper() if lang else "CODE"
    escaped = html.escape(code)
    return (
        '<div class="code-block">'
        '<div class="code-header">'
        f'<span class="code-lang">{html.escape(lang_label)}</span>'
        '<button class="copy-btn" type="button" data-copy-code="1">Copy</button>'
        "</div>"
        f'<pre><code class="language-{html.escape(lang or "text")}">{escaped}</code></pre>'
        "</div>"
    )


def split_sections(md_text: str, level: int = 2) -> list[tuple[str, str]]:
    """Split markdown into (heading_title, body_md) for headings at `level`, ignoring fenced blocks."""
    lines = md_text.splitlines()
    sections: list[tuple[str, list[str]]] = []
    current_title = "__intro__"
    current_lines: list[str] = []
    in_fence = False
    prefix = "#" * level + " "

    for line in lines:
        if re.match(r"^```", line.strip()):
            in_fence = not in_fence
            current_lines.append(line)
            continue
        if not in_fence and line.startswith(prefix) and not line.startswith("#" * (level + 1)):
            sections.append((current_title, current_lines))
            current_title = line[len(prefix) :].strip()
            current_lines = []
        else:
            current_lines.append(line)
    sections.append((current_title, current_lines))
    return [(t, "\n".join(ls).strip()) for t, ls in sections]


def extract_reading_items(section_md: str, lec_num: int) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    idx = 0
    url_pat = re.compile(r"https://gitlab\.com/qemu-project/qemu/-/(?:blob|tree)/master/[^)\s]+")
    for line in section_md.splitlines():
        m = re.match(r"^[-*]\s+(.*)$", line.strip())
        if not m:
            continue
        content = m.group(1).strip()
        fm = url_pat.search(content)
        if not fm:
            continue
        url = fm.group(0)
        um = QEMU_UPSTREAM_RE.match(url)
        if not um:
            continue
        idx += 1
        kind, rel_path, line_start, line_end = um.groups()
        rel_path = rel_path.rstrip("/")
        line_start = line_start or ""
        line_end = line_end or ""
        lines_label = f"L{line_start}" + (f"-L{line_end}" if line_end else "") if line_start else ""
        copy_val = f"{rel_path}:{line_start}" if line_start else rel_path
        desc = content
        if "—" in content:
            desc = content.split("—", 1)[1].strip()
        file_links = re.findall(r"\[([^\]]+)\]\((https://gitlab\.com/qemu-project/qemu/-/[^)]+)\)", content)
        items.append(
            {
                "id": f"lec{lec_num}-read-{idx}",
                "label": strip_md_inline(file_links[0][0]) if file_links else rel_path,
                "relPath": rel_path,
                "kind": kind,
                "lineStart": line_start,
                "lines": lines_label,
                "upstreamUrl": url,
                "copyPath": copy_val,
                "descHtml": render_inline(desc),
                "rawHtml": render_inline(content),
            }
        )
    return items


def extract_labs(section_md: str, lec_num: int) -> dict[str, Any]:
    sub_secs = split_sections(section_md, level=3)
    intro_md = ""
    labs: list[dict[str, Any]] = []
    for idx, (title, body) in enumerate(sub_secs):
        if title == "__intro__":
            intro_md = body
            continue
        commands = re.findall(r"```bash\s*(.*?)```", body, flags=re.DOTALL)
        monitor_cmds = re.findall(r"```text\s*(.*?)```", body, flags=re.DOTALL)
        used = set()
        labs.append(
            {
                "id": f"lec{lec_num}-lab-{len(labs) + 1}",
                "title": strip_md_inline(title),
                "html": md_to_html(body, used_slugs=used, toc=None, collect_headings=False),
                "bashCommands": [c.strip() for c in commands],
                "textBlocks": [c.strip() for c in monitor_cmds],
            }
        )
    return {
        "introHtml": md_to_html(intro_md, collect_headings=False) if intro_md else "",
        "items": labs,
    }


def extract_checkpoints(section_md: str, lec_num: int) -> list[dict[str, Any]]:
    sub_secs = split_sections(section_md, level=3)
    items: list[dict[str, Any]] = []
    for title, body in sub_secs:
        if title == "__intro__":
            continue
        dm = re.search(r"<details[^>]*>\s*<summary[^>]*>.*?</summary>(.*?)</details>", body, flags=re.DOTALL | re.IGNORECASE)
        answer_md = dm.group(1).strip() if dm else body
        prompt_md = re.sub(r"<details[^>]*>.*?</details>", "", body, flags=re.DOTALL | re.IGNORECASE).strip()
        qid_m = re.match(r"^(Q\d+)\.?\s*(.*)$", strip_md_inline(title))
        code = qid_m.group(1) if qid_m else f"Q{len(items) + 1}"
        q_title = qid_m.group(2).strip() if qid_m else strip_md_inline(title)
        items.append(
            {
                "id": f"lec{lec_num}-cp-{code.lower()}",
                "code": code,
                "titleHtml": render_inline(title),
                "shortTitle": q_title,
                "promptHtml": md_to_html(prompt_md, collect_headings=False) if prompt_md else "",
                "answerHtml": md_to_html(answer_md, collect_headings=False),
            }
        )
    return items


def split_slide_blocks(raw_md: str) -> list[str]:
    """Split slide markdown on standalone `---` lines, ignoring fences and HTML comments."""
    blocks: list[str] = []
    cur: list[str] = []
    in_fence = False
    in_comment = False

    for line in raw_md.splitlines():
        s = line.strip()
        if not in_comment and re.match(r"^```", s):
            in_fence = not in_fence
            cur.append(line)
            continue
        if not in_fence:
            if "<!--" in s and "-->" not in s:
                in_comment = True
            elif in_comment and "-->" in s:
                in_comment = False
                cur.append(line)
                continue
            if not in_comment and s == "---":
                text = "\n".join(cur).strip()
                if text:
                    blocks.append(text)
                cur = []
                continue
        cur.append(line)

    tail = "\n".join(cur).strip()
    if tail:
        blocks.append(tail)
    return blocks


def parse_slides_md(slides_path: Path) -> list[dict[str, Any]]:
    if not slides_path.exists():
        return []
    raw = slides_path.read_text(encoding="utf-8")
    blocks = split_slide_blocks(raw)
    slides: list[dict[str, Any]] = []

    for idx, block in enumerate(blocks, start=1):
        sec_m = re.search(r"<!--\s*section:\s*(.*?)\s*-->", block)
        section = sec_m.group(1).strip() if sec_m else f"Slide {idx}"

        wid_m = re.search(r"<!--\s*widget:\s*(\w+)\s*-->", block)
        widget = wid_m.group(1).strip() if wid_m else None

        notes_m = re.search(r"<!--\s*notes:\s*(.*?)\s*-->", block, flags=re.DOTALL)
        notes_md = notes_m.group(1).strip() if notes_m else ""

        # Strip HTML comment directives from slide body
        body_md = re.sub(r"<!--.*?-->", "", block, flags=re.DOTALL).strip()

        tm = re.search(r"^#{1,2}\s+(.*)$", body_md, flags=re.MULTILINE)
        title = strip_md_inline(tm.group(1)) if tm else section

        used: set[str] = set()
        body_html = md_to_html(body_md, used_slugs=used, toc=None, collect_headings=False)
        notes_html = md_to_html(notes_md, used_slugs=set(), toc=None, collect_headings=False) if notes_md else ""

        slides.append(
            {
                "index": idx,
                "section": section,
                "title": title,
                "widget": widget,
                "bodyHtml": body_html,
                "notesHtml": notes_html,
            }
        )
    return slides


def parse_capstone(cap_path: Path, published_nums: set[int]) -> dict[str, Any] | None:
    if not cap_path.exists():
        return None
    raw = cap_path.read_text(encoding="utf-8")
    tm = re.search(r"^#\s+(.*)$", raw, flags=re.MULTILINE)
    title = strip_md_inline(tm.group(1)) if tm else "Capstone Case Study"
    prereqs = [1, 2, 3, 4, 5, 6, 7]
    used: set[str] = set()
    body_html = md_to_html(raw, used_slugs=used, toc=None, collect_headings=False)
    return {
        "title": title,
        "prereqs": prereqs,
        "prereqMetCount": sum(1 for n in prereqs if n in published_nums),
        "html": body_html,
        "hasWidget": "pixel",
    }


def parse_lecture(md_path: Path, lec_num: int) -> dict[str, Any]:
    raw = md_path.read_text(encoding="utf-8")
    used_slugs: set[str] = set()
    toc: list[dict[str, Any]] = []
    full_html = md_to_html(raw, used_slugs=used_slugs, toc=toc, collect_headings=True)

    # First H1 as title
    tm = re.search(r"^#\s+(.*)$", raw, flags=re.MULTILINE)
    title = strip_md_inline(tm.group(1)) if tm else md_path.stem

    sections = split_sections(raw, level=2)
    reading_items: list[dict[str, Any]] = []
    labs_data: dict[str, Any] = {"introHtml": "", "items": []}
    checkpoints: list[dict[str, Any]] = []
    case_study_title = ""
    case_study_html = ""
    theory_refs_html = ""

    for sec_title, sec_body in sections:
        if "Required Reading" in sec_title:
            reading_items = extract_reading_items(sec_body, lec_num)
            sub_secs = split_sections(sec_body, level=3)
            for st, sb in sub_secs:
                if "Theory" in st or "References" in st:
                    theory_refs_html = md_to_html(sb, collect_headings=False)
        elif "Hands-on Lab" in sec_title:
            labs_data = extract_labs(sec_body, lec_num)
        elif "Checkpoints" in sec_title or "Recitation" in sec_title:
            checkpoints = extract_checkpoints(sec_body, lec_num)
        elif "Case Study" in sec_title:
            case_study_title = strip_md_inline(sec_title)
            cs_used: set[str] = set()
            case_study_html = md_to_html(sec_body, used_slugs=cs_used, toc=None, collect_headings=False)

    slides_path = LECTURES_DIR / f"lecture-{lec_num:02d}-slides.md"
    slides = parse_slides_md(slides_path)

    return {
        "number": lec_num,
        "slug": md_path.stem,
        "filePath": f"lectures/{md_path.name}",
        "title": title,
        "toc": toc,
        "html": full_html,
        "slides": slides,
        "readingItems": reading_items,
        "theoryRefsHtml": theory_refs_html,
        "labs": labs_data,
        "checkpoints": checkpoints,
        "caseStudy": {
            "title": case_study_title,
            "html": case_study_html,
        }
        if case_study_html
        else None,
    }


def build_course_data() -> dict[str, Any]:
    lecture_files = sorted(
        p for p in LECTURES_DIR.glob("lecture-*.md")
        if not p.stem.endswith("-slides")
    )
    lectures: list[dict[str, Any]] = []
    for path in lecture_files:
        m = re.match(r"lecture-(\d+)", path.stem)
        num = int(m.group(1)) if m else len(lectures) + 1
        lectures.append(parse_lecture(path, num))

    published_nums = {lec["number"] for lec in lectures}
    capstone = parse_capstone(LECTURES_DIR / "capstone-pixel-phone-buds.md", published_nums)

    syllabus = [
        {
            "number": 1,
            "title": "Virtualization Landscape, QEMU Boot State Machine, Event Loop & BQL",
            "summary": "Popek-Goldberg theorem, TCG vs HVF, modern landscape (crosvm/Firecracker/containers/TEE), 6-stage MachineInitPhase, macOS CFRunLoop thread handoff, and BQL.",
            "anchors": ["system/main.c", "system/vl.c", "system/runstate.c", "util/main-loop.c", "include/hw/core/qdev.h", "include/qemu/main-loop.h"],
            "status": "published" if 1 in published_nums else "planned",
        },
        {
            "number": 2,
            "title": "QOM & qdev: Building a Virtual Motherboard in C",
            "summary": "TypeInfo registration, inheritance/interfaces, properties, realize/unrealize lifecycle, and dissecting how ARM virt wires CPU, RAM, PL011, and GICv3.",
            "anchors": ["qom/object.c", "hw/core/qdev.c", "hw/arm/virt.c", "docs/devel/qom.rst"],
            "status": "published" if 2 in published_nums else "planned",
        },
        {
            "number": 3,
            "title": "Memory Subsystem & MMIO Dispatch",
            "summary": "MemoryRegion hierarchy, AddressSpace, RCU-updated FlatView snapshots, RAM backing, and how guest memory accesses route to device callbacks.",
            "anchors": ["docs/devel/memory.rst", "system/memory.c", "info mtree"],
            "status": "published" if 3 in published_nums else "planned",
        },
        {
            "number": 4,
            "title": "TCG Dynamic Binary Translation (Part 1): Frontend & IR",
            "summary": "Translation Block (TB) boundaries, decodetree decoding, guest instructions to TCG Ops IR, and -d in_asm,op,out_asm inspection.",
            "anchors": ["docs/devel/tcg.rst", "docs/devel/tcg-ops.rst", "accel/tcg/", "target/arm/"],
            "status": "published" if 4 in published_nums else "planned",
        },
        {
            "number": 5,
            "title": "TCG Dynamic Binary Translation (Part 2): Backend, SoftMMU & MTTCG",
            "summary": "Software TLB fast/slow paths, block chaining, code cache invalidation, and multi-threaded MTTCG memory ordering.",
            "anchors": ["accel/tcg/", "tcg/aarch64/", "docs/devel/multi-thread-tcg.rst"],
            "status": "published" if 5 in published_nums else "planned",
        },
        {
            "number": 6,
            "title": "Hardware-Assisted Virtualization: HVF (macOS) vs KVM (Linux)",
            "summary": "vCPU execution loops, Stage-2/EPT page tables, MMIO/sysreg VMExit handling, and interrupt injection side-by-side.",
            "anchors": ["accel/hvf/", "accel/kvm/", "target/arm/hvf/"],
            "status": "published" if 6 in published_nums else "planned",
        },
        {
            "number": 7,
            "title": "Devices, Interrupts (GIC/IRQ), VirtIO & IOThread Concurrency",
            "summary": "IRQ/GPIO wiring, PL011 and PCIe device anatomy, Virtqueue ring buffers, and AioContext / IOThread asynchronous concurrency.",
            "anchors": ["docs/devel/qdev-api.rst", "docs/devel/virtio-backends.rst", "docs/devel/multiple-iothreads.rst"],
            "status": "published" if 7 in published_nums else "planned",
        },
        {
            "number": 8,
            "title": "Observability & Building Your First Custom MMIO Device + qtest",
            "summary": "Monitor/QMP, tracing, GDB stub workflows, implementing a minimal MMIO peripheral, and writing automated qtest unit tests.",
            "anchors": ["tests/qtest/", "docs/devel/tracing.rst", "docs/system/gdb.rst"],
            "status": "published" if 8 in published_nums else "planned",
        },
    ]

    environment = [
        {"label": "Host OS", "value": "macOS (arm64 / Apple Silicon)"},
        {"label": "QEMU Version", "value": "11.2.50 (v11.2.0-562-ga8576ec53c)"},
        {"label": "Pre-built Binary", "value": "<QEMU_REPO>/build/qemu-system-aarch64"},
        {"label": "Enabled Accelerators", "value": "hvf (Hypervisor.framework) · tcg"},
        {"label": "Debugger", "value": "/usr/bin/lldb (full debug symbols)"},
        {"label": "Upstream Repository", "value": "https://gitlab.com/qemu-project/qemu"},
    ]

    references = [
        {
            "kind": "University Course",
            "name": "MIT 6.1810 / 6.828",
            "desc": "Operating System Engineering: xv6/JOS labs and classic Virtual Machines lectures (Popek-Goldberg, Trap-and-Emulate, Shadow Page Tables).",
            "links": [
                {"label": "6.1810 Home", "url": "https://pdos.csail.mit.edu/6.1810/"},
                {"label": "6.828 Archive", "url": "https://pdos.csail.mit.edu/6.828/"},
            ],
        },
        {
            "kind": "University Course",
            "name": "UCB CS162",
            "desc": "Operating Systems and Systems Programming: privilege transitions, virtual memory (GVA -> GPA -> HPA), and interrupts.",
            "links": [{"label": "cs162.org", "url": "https://cs162.org"}],
        },
        {
            "kind": "University Course",
            "name": "IIT Bombay CS695",
            "desc": "Virtualization & Cloud Computing: closest public university course to KVM + QEMU engineering internals.",
            "links": [{"label": "Course Home", "url": "https://www.cse.iitb.ac.in/~mythili/virtcc/"}],
        },
        {
            "kind": "University Course",
            "name": "Stanford CS140/CS111 & CMU 15-410",
            "desc": "Classic systems kernel engineering, protection rings, context switching, and memory isolation.",
            "links": [],
        },
        {
            "kind": "Seminal Paper",
            "name": "Popek & Goldberg (1974)",
            "desc": "Formal Requirements for Virtualizable Third Generation Architectures — the three requirements and virtualizability theorem.",
            "links": [],
        },
        {
            "kind": "Seminal Paper",
            "name": "Adams & Agesen (ASPLOS '06)",
            "desc": "A Comparison of Software and Hardware Techniques for x86 Virtualization — binary translation vs early hardware virtualization.",
            "links": [],
        },
        {
            "kind": "Seminal Paper",
            "name": "Fabrice Bellard (USENIX ATC '05)",
            "desc": "QEMU, a Fast and Portable Dynamic Translator — original QEMU architecture and dynamic translation design.",
            "links": [],
        },
        {
            "kind": "Official Videos",
            "name": "QEMU Dev Starter Guide",
            "desc": "Official developer walkthrough (also linked in docs/devel/codebase.rst) for rapid codebase orientation.",
            "links": [
                {"label": "General overview", "url": "https://www.youtube.com/watch?v=OCBLTMKLGAk"},
                {"label": "System mode", "url": "https://www.youtube.com/watch?v=jrZ56K3Sl_k"},
            ],
        },
    ]

    return {
        "courseCode": "CS 290Q",
        "courseTitle": "QEMU Architecture & Virtualization Engineering",
        "subtitle": "From Popek-Goldberg theory to QEMU 11.2.50 internals and Apple Silicon labs",
        "generatedAt": datetime.now().strftime("%Y-%m-%d %H:%M"),
        "qemuRepo": QEMU_REPO,
        "environment": environment,
        "references": references,
        "syllabus": syllabus,
        "lectures": lectures,
        "capstone": capstone,
    }


def main() -> None:
    data = build_course_data()
    OUT_JS.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(data, ensure_ascii=False, indent=2).replace("</script>", "<\\/script>")
    OUT_JS.write_text(f"// Auto-generated by build_site.py — do not edit manually.\nwindow.QEMU_COURSE_DATA = {payload};\n", encoding="utf-8")
    print(f"Generated {OUT_JS} ({OUT_JS.stat().st_size:,} bytes)")
    for lec in data["lectures"]:
        print(
            f"  Lec {lec['number']}: {lec['title']} | "
            f"slides={len(lec['slides'])} toc={len(lec['toc'])} reading={len(lec['readingItems'])} "
            f"labs={len(lec['labs']['items'])} checkpoints={len(lec['checkpoints'])} "
            f"caseStudy={'yes' if lec['caseStudy'] else 'no'}"
        )
    if data.get("capstone"):
        c = data["capstone"]
        print(f"  Capstone: {c['title']} | prereqs={c['prereqs']} met={c['prereqMetCount']}/{len(c['prereqs'])}")


if __name__ == "__main__":
    main()
