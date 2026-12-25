import { toCsv } from "./institution-lookup";
import type { Cell } from "./survey-questions";

/** Saves text the browser already holds. Nothing is sent anywhere. */
export function downloadFile(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The table comes first, then a blank line, then what the numbers mean, because a saved file loses the captions around it. */
export function downloadTable(name: string, header: string[], rows: Cell[][], notes: string[][]) {
  downloadFile(`${name.replace(/[\\/:*?"<>|\s]+/g, "_")}.csv`, toCsv([header, ...rows.map((row) => row.map((cell) => cell ?? "")), [], ...notes]), "text/csv");
}
