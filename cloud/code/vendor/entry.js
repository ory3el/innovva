/* Innovva Code — bundle do CodeMirror 6.
   Expõe window.InnovvaCM = { createEditor, languages }.
   As cores vêm de variáveis CSS (--ed-*, --tok-*) definidas em /cloud/code/styles.css,
   então o editor segue o tema claro/escuro da página sem precisar ser reconfigurado. */
import { EditorState, Compartment, Prec } from "@codemirror/state";
import {
  EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter,
  drawSelection, dropCursor, rectangularSelection, highlightSpecialChars
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import {
  indentOnInput, bracketMatching, foldGutter, foldKeymap, syntaxHighlighting,
  HighlightStyle, StreamLanguage, indentUnit
} from "@codemirror/language";
import { search, searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { tags as t } from "@lezer/highlight";

import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { sql, PostgreSQL } from "@codemirror/lang-sql";
import { python } from "@codemirror/lang-python";
import { php } from "@codemirror/lang-php";
import { java } from "@codemirror/lang-java";
import { cpp } from "@codemirror/lang-cpp";
import { markdown } from "@codemirror/lang-markdown";
import { xml } from "@codemirror/lang-xml";
import { yaml } from "@codemirror/lang-yaml";
import { shell } from "@codemirror/legacy-modes/mode/shell";

/* ---------- Linguagens (id → extensão do CodeMirror) ---------- */
const LANGS = {
  plaintext:  { label: "Texto simples", ext: () => [] },
  html:       { label: "HTML",       ext: () => html() },
  css:        { label: "CSS",        ext: () => css() },
  javascript: { label: "JavaScript", ext: () => javascript() },
  jsx:        { label: "JSX",        ext: () => javascript({ jsx: true }) },
  typescript: { label: "TypeScript", ext: () => javascript({ typescript: true }) },
  tsx:        { label: "TSX",        ext: () => javascript({ typescript: true, jsx: true }) },
  json:       { label: "JSON",       ext: () => json() },
  sql:        { label: "SQL",        ext: () => sql({ dialect: PostgreSQL }) },
  python:     { label: "Python",     ext: () => python() },
  php:        { label: "PHP",        ext: () => php() },
  java:       { label: "Java",       ext: () => java() },
  c:          { label: "C",          ext: () => cpp() },
  cpp:        { label: "C++",        ext: () => cpp() },
  markdown:   { label: "Markdown",   ext: () => markdown() },
  xml:        { label: "XML",        ext: () => xml() },
  yaml:       { label: "YAML",       ext: () => yaml() },
  shell:      { label: "Shell",      ext: () => StreamLanguage.define(shell) }
};
const languages = Object.entries(LANGS).map(([id, v]) => ({ id, label: v.label }));
const languageExtension = id => (LANGS[id] || LANGS.plaintext).ext();

/* ---------- Tema (somente variáveis CSS) ---------- */
const theme = EditorView.theme({
  "&": { height: "100%", color: "var(--ed-fg)", backgroundColor: "var(--ed-bg)", fontSize: "13.5px" },
  ".cm-scroller": { fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", lineHeight: "1.65", overflow: "auto" },
  ".cm-content": { caretColor: "var(--ed-cursor)", padding: "10px 0" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--ed-cursor)", borderLeftWidth: "2px" },
  "&.cm-focused": { outline: "none" },
  ".cm-gutters": { backgroundColor: "var(--ed-gutter-bg)", color: "var(--ed-gutter-fg)", border: "none", borderRight: "1px solid var(--ed-line)" },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 10px 0 14px", minWidth: "3.2ch" },
  ".cm-activeLine": { backgroundColor: "var(--ed-active-line)" },
  ".cm-activeLineGutter": { backgroundColor: "var(--ed-active-line)", color: "var(--ed-fg)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": { backgroundColor: "var(--ed-selection)" },
  ".cm-selectionMatch": { backgroundColor: "var(--ed-match)" },
  "&.cm-focused .cm-matchingBracket": { backgroundColor: "var(--ed-bracket)", outline: "1px solid var(--ed-bracket-line)" },
  ".cm-foldPlaceholder": { backgroundColor: "var(--ed-line)", border: "none", color: "var(--ed-gutter-fg)" },
  ".cm-specialChar": { color: "var(--tok-invalid)" }
});

const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword], color: "var(--tok-keyword)" },
  { tag: [t.string, t.special(t.string), t.regexp, t.character], color: "var(--tok-string)" },
  { tag: [t.number, t.bool, t.null, t.atom, t.constant(t.name)], color: "var(--tok-number)" },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: "var(--tok-comment)", fontStyle: "italic" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.labelName], color: "var(--tok-function)" },
  { tag: [t.typeName, t.className, t.namespace, t.standard(t.name)], color: "var(--tok-type)" },
  { tag: [t.propertyName, t.attributeName], color: "var(--tok-property)" },
  { tag: [t.tagName, t.angleBracket], color: "var(--tok-tag)" },
  { tag: [t.operator, t.punctuation, t.separator, t.bracket], color: "var(--tok-punct)" },
  { tag: [t.variableName, t.name, t.self], color: "var(--ed-fg)" },
  { tag: [t.meta, t.processingInstruction, t.documentMeta], color: "var(--tok-meta)" },
  { tag: [t.link, t.url], color: "var(--tok-link)", textDecoration: "underline" },
  { tag: t.heading, color: "var(--tok-keyword)", fontWeight: "700" },
  { tag: t.strong, fontWeight: "700" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: t.invalid, color: "var(--tok-invalid)" }
]);

/* ---------- Textos do painel de busca em português ---------- */
const ptBR = EditorState.phrases.of({
  "Find": "Buscar", "Replace": "Substituir", "next": "próximo", "previous": "anterior",
  "all": "todos", "match case": "diferenciar maiúsculas", "regexp": "regex", "by word": "palavra inteira",
  "replace": "substituir", "replace all": "substituir tudo", "close": "fechar",
  "Go to line": "Ir para a linha", "go": "ir", "current match": "ocorrência atual", "on line": "na linha",
  "replaced match on line $": "ocorrência substituída na linha $",
  "replaced $ matches": "$ ocorrências substituídas",
  "Folded lines": "Linhas recolhidas", "Unfolded lines": "Linhas expandidas", "to": "até",
  "folded code": "código recolhido", "unfold": "expandir", "Fold line": "Recolher linha", "Unfold line": "Expandir linha",
  "Selection deleted": "Seleção removida", "Selection match": "Correspondência da seleção"
});

/* ---------- Editor ---------- */
const LARGE_DOC = 500000; // acima disso, desliga recursos mais caros (dobras, destaque de ocorrências)

function createEditor({ parent, doc = "", language = "plaintext", readOnly = false, wrap = false, onDirty, onSave, onCursor }) {
  const langC = new Compartment(), wrapC = new Compartment();
  let baseline = null, dirty = false;

  const setDirty = value => { if (value !== dirty) { dirty = value; onDirty && onDirty(dirty); } };

  const makeState = (text, lang) => {
    const large = text.length > LARGE_DOC;
    return EditorState.create({
      doc: text,
      extensions: [
        ptBR,
        EditorState.readOnly.of(readOnly),
        Prec.highest(keymap.of([{ key: "Mod-s", preventDefault: true, run: () => { onSave && onSave(); return true; } }])),
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightSpecialChars(),
        history(),
        drawSelection(),
        dropCursor(),
        EditorState.allowMultipleSelections.of(true),
        indentOnInput(),
        indentUnit.of("  "),
        syntaxHighlighting(highlight),
        closeBrackets(),
        highlightActiveLine(),
        search({ top: true }),
        ...(large ? [] : [foldGutter(), bracketMatching(), highlightSelectionMatches(), rectangularSelection()]),
        keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, indentWithTab]),
        theme,
        langC.of(languageExtension(lang)),
        wrapC.of(wrap ? EditorView.lineWrapping : []),
        EditorView.updateListener.of(u => {
          if (u.docChanged && baseline) setDirty(!u.state.doc.eq(baseline));
          if (onCursor && (u.selectionSet || u.docChanged)) {
            const head = u.state.selection.main.head, line = u.state.doc.lineAt(head);
            onCursor({ line: line.number, col: head - line.from + 1, lines: u.state.doc.lines });
          }
        })
      ]
    });
  };

  const view = new EditorView({ state: makeState(doc, language), parent });
  baseline = view.state.doc;

  return {
    view,
    /** Carrega outro arquivo (zera o histórico de desfazer). */
    load(text, lang) { view.setState(makeState(text, lang)); baseline = view.state.doc; setDirty(false); },
    getValue: () => view.state.doc.toString(),
    isDirty: () => dirty,
    /** Retrato imutável do texto atual (usado para salvar sem perder o que for digitado durante o envio). */
    snapshot() { const doc = view.state.doc; return { doc, text: doc.toString() }; },
    /** Marca como salvo o texto do retrato (ou o atual); se houve digitação depois, continua "não salvo". */
    markClean(doc) { baseline = doc || view.state.doc; setDirty(!view.state.doc.eq(baseline)); },
    setLanguage(lang) { view.dispatch({ effects: langC.reconfigure(languageExtension(lang)) }); },
    setWrap(on) { view.dispatch({ effects: wrapC.reconfigure(on ? EditorView.lineWrapping : []) }); },
    focus: () => view.focus(),
    destroy: () => view.destroy()
  };
}

window.InnovvaCM = { createEditor, languages };
