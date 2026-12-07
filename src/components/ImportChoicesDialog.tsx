import { useEffect, useRef, useState } from "react";
import { api, Commit, errorMessage } from "../api";
import { ChoiceSheet, ChoiceSummary, detectColumns, lookupTokens, readDecisions, summarize, toCheck } from "../choicesModel";
import { useI18n } from "../i18n";
import { Dialog } from "./Dialog";

/** Values listed under "unrecognized" and "not found"; the counts stay exact. */
const LIST_LIMIT = 30;
const PREVIEW_ROWS = 6;

interface Props {
  /** The file just read; null closes the dialog. */
  file: { name: string; sheet: ChoiceSheet } | null;
  repoRoot: string;
  ticketPattern: string;
  /** Hashes already selected in History. */
  selected: Set<string>;
  onApply: (summary: ChoiceSummary<Commit>) => void;
  onClose: () => void;
}

/**
 * Import choices: confirms the hash and decision columns (asking with a preview when they
 * are not clear), resolves the hashes in the repo and shows what will be checked.
 */
export function ImportChoicesDialog({ file, repoRoot, ticketPattern, selected, onApply, onClose }: Props) {
  const { t, te } = useI18n();
  const [step, setStep] = useState<"columns" | "resolving" | "summary">("columns");
  const [hashCol, setHashCol] = useState(-1);
  const [decisionCol, setDecisionCol] = useState(-1);
  const [summary, setSummary] = useState<ChoiceSummary<Commit> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);

  const resolve = async (sheet: ChoiceSheet, name: string, hash: number, decision: number) => {
    const id = ++request.current;
    setStep("resolving");
    setError(null);
    try {
      const rows = readDecisions(sheet, hash, decision);
      const tokens = lookupTokens(rows);
      const found = tokens.length > 0 ? await api.lookupCommits(repoRoot, tokens.join("\n"), ticketPattern) : { commits: [], unknown: [], merges: [] };
      if (id !== request.current) return;
      setSummary(summarize(name, rows, found));
      setStep("summary");
    } catch (e) {
      if (id !== request.current) return;
      setError(te(errorMessage(e)));
      setStep("columns");
    }
  };

  useEffect(() => {
    request.current++;
    setSummary(null);
    setError(null);
    if (!file) return;
    const found = detectColumns(file.sheet);
    setHashCol(found.hash ?? found.hashCandidates[0] ?? -1);
    setDecisionCol(found.decision ?? found.decisionCandidates[0] ?? -1);
    if (!found.ambiguous && found.hash !== null && found.decision !== null) resolve(file.sheet, file.name, found.hash, found.decision);
    else setStep("columns");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);

  if (!file) return <Dialog open={false} title="" onClose={onClose} footer={null} children={null} />;
  const { sheet, name } = file;
  const columnName = (i: number) => sheet.headers[i]?.trim() || t("choices.columnN", { n: i + 1 });
  const canContinue = hashCol >= 0 && decisionCol >= 0 && hashCol !== decisionCol;
  const checking = summary ? toCheck(summary, selected) : [];

  const columnSelect = (label: string, value: number, onChange: (v: number) => void) => (
    <label className="field">
      <span>{label}</span>
      <select className="input" value={value} onChange={(e) => onChange(Number(e.target.value))}>
        <option value={-1}>{t("choices.choose")}</option>
        {sheet.headers.map((_, i) => (
          <option key={i} value={i}>
            {columnName(i)}
          </option>
        ))}
      </select>
    </label>
  );

  const list = (items: string[]) => (
    <ul className="choices-list mono">
      {items.slice(0, LIST_LIMIT).map((item, i) => (
        <li key={i}>{item}</li>
      ))}
      {items.length > LIST_LIMIT && <li>{t("choices.more", { count: items.length - LIST_LIMIT })}</li>}
    </ul>
  );

  return (
    <Dialog
      open
      title={t("choices.dialogTitle", { name })}
      onClose={onClose}
      footer={
        <>
          {step === "summary" && (
            <button className="btn ghost" onClick={() => setStep("columns")}>
              {t("choices.back")}
            </button>
          )}
          <button className="btn" onClick={onClose}>
            {t("common.cancel")}
          </button>
          {step === "summary" && summary ? (
            <button className="btn primary" autoFocus onClick={() => onApply(summary)}>
              {t("choices.apply", { count: checking.length })}
            </button>
          ) : (
            <button className="btn primary" disabled={!canContinue || step === "resolving"} onClick={() => resolve(sheet, name, hashCol, decisionCol)}>
              {t("choices.continue")}
            </button>
          )}
        </>
      }
    >
      {sheet.truncated && <p className="hint">{t("choices.truncated", { count: sheet.rows.length })}</p>}
      {error && <p className="error-text">{error}</p>}
      {sheet.headers.length === 0 ? (
        <p className="hint">{t("choices.empty")}</p>
      ) : step === "resolving" ? (
        <p className="hint">{t("choices.resolving")}</p>
      ) : step === "columns" ? (
        <>
          <p className="hint">{t("choices.columnsHint")}</p>
          <div className="choices-columns">
            {columnSelect(t("choices.hashColumn"), hashCol, setHashCol)}
            {columnSelect(t("choices.decisionColumn"), decisionCol, setDecisionCol)}
          </div>
          <div className="choices-preview" role="region" aria-label={t("choices.preview")} tabIndex={0}>
            <table>
              <thead>
                <tr>
                  <th>{t("choices.row")}</th>
                  {sheet.headers.map((_, i) => (
                    <th key={i} className={i === hashCol || i === decisionCol ? "picked" : undefined}>
                      {columnName(i)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sheet.rows.slice(0, PREVIEW_ROWS).map((row, r) => (
                  <tr key={r}>
                    <td className="muted">{sheet.headerRow + 1 + r}</td>
                    {row.map((cell, i) => (
                      <td key={i} className={i === hashCol || i === decisionCol ? "picked" : undefined}>
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : summary ? (
        <div className="choices-summary">
          <p>
            <strong>{t("choices.summaryYes", { count: summary.yes.length })}</strong>
          </p>
          {summary.yes.length > checking.length && <p className="hint">{t("choices.alreadySelected", { count: summary.yes.length - checking.length })}</p>}
          <p>{t("choices.summaryNo", { count: summary.no.length })}</p>
          <p>{t("choices.summaryEmpty", { count: summary.empty })}</p>
          <p className={summary.unrecognized.length > 0 ? "warn-text" : undefined}>{t("choices.summaryUnrecognized", { count: summary.unrecognized.length })}</p>
          {summary.unrecognized.length > 0 && list(summary.unrecognized.map((u) => t("choices.rowValue", { row: u.row, value: u.value })))}
          <p className={summary.notFound.length > 0 ? "warn-text" : undefined}>{t("choices.summaryNotFound", { count: summary.notFound.length })}</p>
          {summary.notFound.length > 0 && list(summary.notFound.map((u) => t("choices.rowValue", { row: u.row, value: u.hash })))}
          {summary.merges.length > 0 && (
            <>
              <p className="warn-text">{t("choices.summaryMerges", { count: summary.merges.length })}</p>
              {list(summary.merges.map((u) => t("choices.rowValue", { row: u.row, value: u.hash })))}
            </>
          )}
          <p className="hint">{t("choices.keepOwn")}</p>
        </div>
      ) : null}
    </Dialog>
  );
}
