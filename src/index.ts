import {
  AOA2SheetOpts,
  AutoFilterInfo,
  ColInfo,
  ParsingOptions,
  ProtectInfo,
  Range,
  read,
  readFile,
  RowInfo,
  Sheet2JSONOpts,
  utils,
  WorkBook as XLSXWorkBook,
  write,
  WritingOptions,
} from "xlsx";

import "./config";
import { isString } from "./helpers";
import { WorkBook } from "./workbook";

// SheetJS is bundled, so re-export the types its signatures use, letting consumers name them (eg. when emitting
// declarations) without installing xlsx themselves
export type {
  AOA2SheetOpts,
  AutoFilterInfo,
  CellAddress,
  ColInfo,
  ParsingOptions,
  ProtectInfo,
  Range,
  RowInfo,
  Sheet2JSONOpts,
  WorkSheet as SheetJSWorkSheet,
  WritingOptions,
} from "xlsx";

const readWorkBook = (mixed: unknown, options: ParsingOptions) => {
  if (isString(mixed)) {
    return readFile(mixed, options);
  }
  // Without an explicit type, SheetJS reads a Buffer as a plain array and skips codepage decoding (#198). Only
  // force it for a non-utf8 codepage: with codepage 65001, the array path is the one that handles a BOM
  const { codepage } = options;
  const needsBufferType = Buffer.isBuffer(mixed) && codepage !== undefined && codepage !== 65001;
  return read(mixed, needsBufferType ? { type: "buffer", ...options } : options);
};

// Object.keys(workBook.Sheets) would move integer-like names such as "2024" to the front, so rely on SheetNames for the
// order. It also lists sheets that were skipped by the `sheets` option, which are missing from Sheets
const getSheetNames = ({ SheetNames, Sheets }: XLSXWorkBook) => SheetNames.filter((name) => Sheets[name]);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const parse = <T = any[]>(mixed: unknown, options: Sheet2JSONOpts & ParsingOptions = {}) => {
  const { dateNF, header = 1, range, blankrows, defval, raw = true, rawNumbers, ...otherOptions } = options;
  // Dense sheets parse faster and lighter (#213), but a range function may read cells by address, which only
  // sparse sheets allow, and sheet_to_json does not fill blank dense rows with defval
  const dense = typeof range !== "function" && defval === undefined;
  const workBook = readWorkBook(mixed, { dateNF, raw, dense, ...otherOptions });
  return getSheetNames(workBook).map((name) => {
    const sheet = workBook.Sheets[name]!;
    return {
      name,
      data: utils.sheet_to_json<T>(sheet, {
        dateNF,
        header,
        range: typeof range === "function" ? range(sheet) : range,
        blankrows,
        defval,
        raw,
        rawNumbers,
      }),
    };
  });
};

export const parseMetadata = (mixed: unknown, options: ParsingOptions = {}) => {
  const workBook = readWorkBook(mixed, options);
  return getSheetNames(workBook).map((name) => {
    const sheet = workBook.Sheets[name]!;
    return { name, data: sheet["!ref"] ? utils.decode_range(sheet["!ref"]) : null };
  });
};

export type WorkSheetOptions = {
  /** Column Info */
  "!cols"?: ColInfo[];

  /** Row Info */
  "!rows"?: RowInfo[];

  /** Merge Ranges */
  "!merges"?: Range[];

  /** Worksheet Protection info */
  "!protect"?: ProtectInfo;

  /** AutoFilter info */
  "!autofilter"?: AutoFilterInfo;
};

export type WorkSheet<T = unknown> = {
  name: string;
  data: T[][];
  options?: WorkSheetOptions;
};

export type BuildOptions = WorkSheetOptions & {
  parseOptions?: AOA2SheetOpts;
  writeOptions?: WritingOptions;
  sheetOptions?: WorkSheetOptions;
};

export const build = (
  worksheets: WorkSheet[],
  { parseOptions = {}, writeOptions = {}, sheetOptions = {}, ...otherOptions }: BuildOptions = {},
): Buffer => {
  const { bookType = "xlsx", bookSST = false, type = "buffer", ...otherWriteOptions } = writeOptions;
  const legacyOptions: WorkSheetOptions = {};
  for (const [key, value] of Object.entries(otherOptions)) {
    if (["!cols", "!rows", "!merges", "!protect", "!autofilter"].includes(key)) {
      console.debug(`Deprecated options['${key}'], please use options.sheetOptions['${key}'] instead.`);
      Object.assign(legacyOptions, { [key]: value });
      continue;
    }
    console.debug(`Unknown options['${key}'], please use options.parseOptions / options.writeOptions`);
  }
  const workBook = worksheets.reduce<WorkBook>((soFar, { name, data, options = {} }, index) => {
    const sheetName = name || `Sheet_${index}`;
    const sheetData = utils.aoa_to_sheet(data, parseOptions);
    soFar.SheetNames.push(sheetName);
    soFar.Sheets[sheetName] = sheetData;
    Object.assign(soFar.Sheets[sheetName]!, legacyOptions, sheetOptions, options);
    return soFar;
  }, new WorkBook());
  return write(workBook, { bookType, bookSST, type, ...otherWriteOptions });
};

export default { parse, parseMetadata, build };
