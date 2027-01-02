import { BadRequestException } from "@nestjs/common";
import * as XLSX from "xlsx";
import type { AnnualObjectivesRepository } from "./annual-objectives.repository";

type Objectives = Awaited<ReturnType<AnnualObjectivesRepository["list"]>>;
type Options = Awaited<ReturnType<AnnualObjectivesRepository["options"]>>;
type CatalogEntry = Options["catalogs"][string][number];
type WorkbookTeam = Options["teams"][number];
type KeyResult = Objectives[number]["keyResults"][number];
type Input = Record<string, string | number>;
export type OkrFilters = { year: number; teamId: string; cycle: string; level: string; status: string; search: string };
export type OkrWorkbookContext = { filters: OkrFilters; team: WorkbookTeam; objectives: Objectives; options: Options };
export type OkrOperation =
  | { kind: "objective"; reference: string; input: Input }
  | { kind: "newKr"; objectiveId?: string; reference?: string; input: Input }
  | { kind: "updateKr"; id: string; input: Input };

const rowLimit = 300;
const lastRow = rowLimit + 1;
const newObjective = "Nuevo objetivo";
const newKr = "Nuevo KR";
const sheetName = "Carga";
const headers = ["Objetivo", "Resultado clave", "Código objetivo", "Código KR", "Ciclo existente",
  "Referencia automática", "Nombre objetivo nuevo", "Área de enfoque", "Tipo de objetivo", "Objetivo corporativo",
  "Nombre KR nuevo", "Ciclo KR nuevo", "Sentido", "Unidad",
  "Línea base", "Meta", "Valor actual", "Fecha línea base", "Fecha de corte", "Estado del KR nuevo", "Estado del registro"];
const measurements = ["baseline", "target", "actual", "baselineDate", "cutoffDate"] as const;
const dateFields = [headers[17], headers[18]];
const keyResultFields = [
  { index: 11, field: "cycleId", catalog: "CICLO", label: "Ciclo", list: "Ciclos", storage: "L" },
  { index: 12, field: "directionId", catalog: "DIRECCION_INDICADOR", label: "Sentido", list: "Sentidos", storage: "M" },
  { index: 13, field: "unitId", catalog: "UNIDAD_KR", label: "Unidad", list: "Unidades", storage: "N" },
  { index: 19, field: "resultStatusId", catalog: "ESTADO_RESULTADO_CLAVE", label: "Estado del resultado", list: "EstadosKR", storage: "O" },
  { index: 20, field: "recordStatusId", catalog: "ESTADO_REGISTRO_OBJETIVO", label: "Estado del registro", list: "EstadosRegistroKR", storage: "H" },
] as const;
const objectiveDetails = [
  { name: "Equipo registrado", width: 32, value: (item: Objectives[number]) => item.team ? `${item.team.sourceId} · ${item.team.name}` : "" },
  { name: "Año registrado", width: 17, value: (item: Objectives[number]) => item.year },
  { name: "Nivel registrado", width: 20, value: (item: Objectives[number]) => item.level.name },
  { name: "Área de enfoque registrada", width: 30, value: (item: Objectives[number]) => item.focusArea.name },
  { name: "Tipo de objetivo registrado", width: 29, value: (item: Objectives[number]) => item.type.name },
  { name: "Objetivo corporativo vinculado", width: 50, value: (item: Objectives[number]) => item.corporateObjective
    ? `${item.corporateObjective.sourceId} · ${item.corporateObjective.objective}` : "" },
  { name: "Nombre completo del objetivo", width: 52, value: (item: Objectives[number]) => item.objective },
  { name: "Estado del objetivo", width: 22, value: (item: Objectives[number]) => item.recordStatus.name },
  { name: "KR vinculados", width: 17, value: (item: Objectives[number]) => item._count.keyResults },
  { name: "Iniciativas vinculadas", width: 23, value: (item: Objectives[number]) => item._count.initiatives },
  { name: "Negocio / programa registrado", width: 34, value: (item: Objectives[number]) => item.business?.name ?? item.program?.name ?? "" },
  { name: "Unidad organizativa del equipo", width: 35, value: (_item: Objectives[number], team: WorkbookTeam) => team.unit?.name ?? "" },
  { name: "Cumplimiento del objetivo", width: 28, value: (item: Objectives[number]) => {
    const scores = item.keyResults.flatMap(kr => kr.achievement === null ? [] : [kr.achievement]);
    return scores.length ? `${Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length)}%` : "";
  } },
];
const krDetails = [
  { name: "Dirección / sentido registrado", width: 29, value: (item: KeyResult) => item.direction.name },
  { name: "Unidad registrada", width: 21, value: (item: KeyResult) => item.unit?.name ?? "" },
  { name: "Línea base registrada", width: 22, value: (item: KeyResult) => item.baseline ?? "" },
  { name: "Meta registrada", width: 18, value: (item: KeyResult) => item.target ?? "" },
  { name: "Valor actual registrado", width: 24, value: (item: KeyResult) => item.actual ?? "" },
  { name: "Fecha de línea base registrada", width: 31, value: (item: KeyResult) => displayDate(dateText(item.baselineDate)) },
  { name: "Fecha de corte registrada", width: 27, value: (item: KeyResult) => displayDate(dateText(item.cutoffDate)) },
  { name: "Nombre completo del KR", width: 52, value: (item: KeyResult) => item.keyResult },
  { name: "Estado del resultado", width: 23, value: (item: KeyResult) => item.resultStatus?.name ?? "" },
  { name: "Estado del registro del KR", width: 28, value: (item: KeyResult) => item.recordStatus.name },
  { name: "Cumplimiento del KR", width: 24, value: (item: KeyResult) => item.achievement === null ? "" : `${item.achievement}%` },
];
const inputWidths = [32, 32, 18, 15, 21, 23, 45, 22, 24, 45, 46, 21, 19, 19, 19, 17, 22, 26, 25, 29, 29];
const entryName = (name: string, index: number) => {
  const field = keyResultFields.find(item => item.index === index);
  if (field) return `${field.label} por cargar`;
  if (index === 10) return "Nombre KR por cargar";
  return index >= 14 && index <= 18 ? `${name} por cargar` : name;
};
const fields = headers.map((name, index) => ({
  name: entryName(name, index), width: inputWidths[index], editable: index < 2 || index >= 6, hidden: index === 5,
}));
const helperFields = ["Orden del objetivo nuevo", "Selección objetivo", "Fila del KR"].map(name => ({ name, width: 15, hidden: true }));
const columns = [
  ...fields.slice(0, 5), ...krDetails.slice(0, 5), ...fields.slice(14, 19),
  ...fields.slice(10, 14), ...fields.slice(19),
  ...objectiveDetails, ...krDetails.slice(5), ...fields.slice(6, 10), fields[5], ...helperFields,
];
const inputColumn = new Map(columns.map(({ name }, index) => [name, XLSX.utils.encode_col(index)]));
const columnFor = (name: string) => inputColumn.get(name)!;
const cleanLabel = (value: string) => value.replace(/ +/g, " ").trim();
const objectiveLabel = (row: Objectives[number]) => cleanLabel(`${row.sourceId} · ${row.objective}`.slice(0, 240));
const krLabel = (row: Objectives[number]["keyResults"][number]) =>
  cleanLabel(`${row.sourceId} · ${row.keyResult}`.slice(0, 210)) + ` · ${row.cycle.code}`;
const referenceAt = (row: number) => `fila ${row}`;
const newLabel = (reference: string, name: string) => `${cleanLabel(`Nuevo · ${name}`.slice(0, 210))} · ${reference}`;
const catalogLabel = (entry: CatalogEntry) => entry.code === entry.name ? entry.code : `${entry.code} · ${entry.name}`;
const xml = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function visibleObjectives({ objectives, filters }: OkrWorkbookContext) {
  const search = filters.search.trim().toLowerCase();
  return objectives.filter(row => (!filters.level || row.level.id === filters.level)
    && (!filters.status || row.recordStatus.id === filters.status)
    && (!search || row.objective.toLowerCase().includes(search)
      || row.keyResults.some(kr => kr.keyResult.toLowerCase().includes(search))))
    .map(row => ({ ...row, keyResults: row.keyResults.filter(kr => !filters.cycle || kr.cycle.id === filters.cycle) }));
}

export function buildOkrWorkbook(context: OkrWorkbookContext): Buffer {
  const { filters, team, options } = context;
  const objectives = visibleObjectives(context);
  const book = XLSX.utils.book_new();
  const input = XLSX.utils.aoa_to_sheet([columns.map(column => column.name)]);
  const catalog = XLSX.utils.aoa_to_sheet([["Objetivo", "Código", null, "KR", "Código KR", "Ciclo"], [newObjective]]);
  const staticObjectives = objectives.length + 1;
  const firstNew = staticObjectives + 2;
  const orderColumn = columnFor(helperFields[0].name);
  const objectiveIndex = columnFor(helperFields[1].name);
  const krRow = columnFor(helperFields[2].name);
  const refColumn = columnFor(headers[5]);
  const newNameColumn = columnFor(headers[6]);
  const names: { Name: string; Ref: string }[] = [
    { Name: "Objetivos", Ref: `OFFSET('Catálogos'!$A$2,0,0,${staticObjectives}+COUNT(Carga!$${orderColumn}$2:$${orderColumn}$${lastRow}),1)` },
  ];
  XLSX.utils.sheet_add_aoa(catalog, objectives.map(item => [objectiveLabel(item), item.sourceId]), { origin: "A3" });
  const objectiveMetadataStart = 15;
  const krMetadataStart = objectiveMetadataStart + objectiveDetails.length;
  const originalObjectives = new Map(context.objectives.map(item => [item.id, item]));
  XLSX.utils.sheet_add_aoa(catalog, [
    objectiveDetails.map(field => field.name), [],
    ...objectives.map(item => objectiveDetails.map(field => field.value(originalObjectives.get(item.id) ?? item, team))),
  ], { origin: { r: 0, c: objectiveMetadataStart } });
  XLSX.utils.sheet_add_aoa(catalog, [krDetails.map(field => field.name)], { origin: { r: 0, c: krMetadataStart } });
  let catalogRow = 2;
  for (const [index, objective] of [null, ...objectives].entries()) {
    const results = objective?.keyResults ?? [];
    XLSX.utils.sheet_add_aoa(catalog, [[newKr], ...results.map(result => [krLabel(result), result.sourceId, catalogLabel(result.cycle)])], { origin: `D${catalogRow}` });
    XLSX.utils.sheet_add_aoa(catalog, [[], ...results.map(result => krDetails.map(field => field.value(result)))],
      { origin: { r: catalogRow - 1, c: krMetadataStart } });
    names.push({ Name: `KR_${index + 1}`, Ref: `'Catálogos'!$D$${catalogRow}:$D$${catalogRow + results.length}` });
    catalogRow += results.length + 1;
  }
  const parents = options.corporateObjectives.filter(item => item.year === filters.year);
  const lists = [
    { field: headers[7], name: "Areas", storage: "I", values: (options.catalogs.AREA_ENFOQUE ?? []).map(catalogLabel) },
    { field: headers[8], name: "Tipos", storage: "J", values: (options.catalogs.TIPO_OBJETIVO ?? []).map(catalogLabel) },
    { field: headers[9], name: "Corporativos", storage: "K", values: parents.map(item => cleanLabel(`${item.sourceId} · ${item.objective}`.slice(0, 240))) },
    ...keyResultFields.map(field => ({
      field: fields[field.index].name, name: field.list, storage: field.storage,
      values: (options.catalogs[field.catalog] ?? []).filter(item => field.field !== "cycleId" || !filters.cycle || item.id === filters.cycle).map(catalogLabel),
    })),
  ];
  for (const list of lists.filter(item => item.values.length)) {
    XLSX.utils.sheet_add_aoa(catalog, [[list.name], ...list.values.map(value => [value])], { origin: list.storage + "1" });
    names.push({ Name: list.name, Ref: `'Catálogos'!$${list.storage}$2:$${list.storage}$${list.values.length + 1}` });
  }
  const exactLabel = (cell: string) => `SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(${cell},"~","~~"),"*","~*"),"?","~?")`;
  const krRange = (index: string) => `INDIRECT("KR_"&IF(OR(${index}<2,${index}>${staticObjectives}),1,${index}))`;
  const setFormula = (field: string, row: number, f: string) => {
    input[columnFor(field) + row] = { t: "s", v: "", f };
  };
  const fromCatalog = (column: string, position: string, condition: string) => {
    const value = `INDEX('Catálogos'!$${column}$2:$${column}$${Math.max(catalogRow - 1, firstNew)},${position})`;
    return `IF(${condition},"",IF(ISBLANK(${value}),"",${value}))`;
  };
  for (let row = 2; row <= lastRow; row++) {
    const objectivePosition = `${objectiveIndex}${row}`;
    const krPosition = `${krRow}${row}`;
    const range = krRange(objectivePosition);
    const noObjective = `OR(${objectivePosition}<2,${objectivePosition}>${staticObjectives})`;
    setFormula(helperFields[1].name, row, `IFERROR(MATCH(${exactLabel(`A${row}`)},Objetivos,0),0)`);
    setFormula(helperFields[2].name, row, `IF(OR(B${row}="",B${row}="${newKr}",${noObjective}),0,IFERROR(ROW(INDEX(${range},MATCH(${exactLabel(`B${row}`)},${range},0)))-1,0))`);
    setFormula(headers[2], row, fromCatalog("B", objectivePosition, noObjective));
    setFormula(headers[3], row, fromCatalog("E", krPosition, `${krPosition}=0`));
    setFormula(headers[4], row, fromCatalog("F", krPosition, `${krPosition}=0`));
    objectiveDetails.forEach((field, index) =>
      setFormula(field.name, row, fromCatalog(XLSX.utils.encode_col(objectiveMetadataStart + index), objectivePosition, noObjective)));
    krDetails.forEach((field, index) =>
      setFormula(field.name, row, fromCatalog(XLSX.utils.encode_col(krMetadataStart + index), krPosition, `${krPosition}=0`)));
    setFormula(headers[5], row, `IF(AND(A${row}="${newObjective}",${newNameColumn}${row}<>""),"fila "&ROW(),"")`);
    setFormula(helperFields[0].name, row, `IF(${refColumn}${row}<>"",COUNT($${orderColumn}$1:${orderColumn}${row - 1})+1,"")`);
    const target = firstNew + row - 2;
    const source = `MATCH(${row - 1},Carga!$${orderColumn}$2:$${orderColumn}$${lastRow},0)`;
    catalog["A" + target] = { t: "s", v: "", f: `IFERROR(TRIM(LEFT("Nuevo · "&INDEX(Carga!$${newNameColumn}$2:$${newNameColumn}$${lastRow},${source}),210))&" · "&INDEX(Carga!$${refColumn}$2:$${refColumn}$${lastRow},${source}),"")` };
  }
  input["!ref"] = `A1:${XLSX.utils.encode_col(columns.length - 1)}${lastRow}`;
  input["!cols"] = columns.map(column => ({ wch: column.width, hidden: "hidden" in column && column.hidden }));
  catalog["!ref"] = `A1:${XLSX.utils.encode_col(krMetadataStart + krDetails.length - 1)}${Math.max(catalogRow - 1, firstNew + rowLimit - 1, ...lists.map(item => item.values.length + 1))}`;
  catalog["!cols"] = [{ wch: 62 }, { wch: 18 }, {}, { wch: 62 }, { wch: 18 }, { wch: 18 }];
  const instructions = XLSX.utils.aoa_to_sheet([
    ["Año", filters.year], ["Equipo", `${team.sourceId} · ${team.name}`], ["ID de equipo", team.id],
    ["Ciclo", options.catalogs.CICLO?.find(item => item.id === filters.cycle)?.name ?? "Todos"],
    ["Nivel", options.catalogs.NIVEL_OBJETIVO?.find(item => item.id === filters.level)?.name ?? "Todos"],
    ["Estado", options.catalogs.ESTADO_REGISTRO_OBJETIVO?.find(item => item.id === filters.status)?.name ?? "Todos"],
    ["Búsqueda", filters.search],
    ["1.", "Selecciona un objetivo y su KR en Carga. Los encabezados verdes identifican las columnas editables y los azules muestran datos registrados."],
    ["2.", "Elige Nuevo objetivo y completa nombre, área y tipo. Para un Programa, selecciona también el objetivo corporativo. El nombre aparecerá en el desplegable para vincular más KR."],
    ["3.", "Elige Nuevo KR y completa su nombre, ciclo y sentido. Usa la unidad y el estado del catálogo si aplican. Mochelab asigna los códigos al guardar."],
    ["4.", "Para actualizar un KR, completa las columnas «por cargar» que quieras cambiar. Deja vacías las demás. Usa fechas DD/MM/AAAA, por ejemplo 30/06/2026."],
    ["5.", `Sube el Excel con el mismo año, equipo y filtros. Hay ${rowLimit} filas disponibles.`],
    ["ID de ciclo", filters.cycle], ["ID de nivel", filters.level], ["ID de estado", filters.status],
  ]);
  instructions["!cols"] = [{ wch: 17 }, { wch: 110 }];
  XLSX.utils.book_append_sheet(book, input, sheetName);
  XLSX.utils.book_append_sheet(book, instructions, "Instrucciones");
  XLSX.utils.book_append_sheet(book, catalog, "Catálogos");
  book.Workbook = { Names: names };

  // SheetJS CE omits validation and protection, so add them to the generated XLSX.
  const archive = XLSX.CFB.read(XLSX.write(book, { type: "buffer", bookType: "xlsx" }), { type: "buffer" });
  const worksheet = XLSX.CFB.find(archive, "/xl/worksheets/sheet1.xml");
  const styles = XLSX.CFB.find(archive, "/xl/styles.xml");
  if (!worksheet?.content || !styles?.content) throw new Error("No se encontró la hoja de carga.");
  const validations = [["A", "Objetivos"], ["B", krRange(`$${objectiveIndex}2`)], ...lists.filter(l => l.values.length).map(l => [columnFor(l.field), l.name])]
    .map(([column, formula]) => `<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="${column}2:${column}${lastRow}"><formula1>${xml(formula)}</formula1></dataValidation>`);
  const checks = `<dataValidations count="${validations.length}">${validations.join("")}</dataValidations>`;
  const styleXml = Buffer.from(styles.content).toString("utf8");
  const styleCount = styleXml.match(/<cellXfs count="(\d+)">/)?.[1];
  const fillCount = styleXml.match(/<fills count="(\d+)">/)?.[1];
  if (styleCount === undefined || fillCount === undefined) throw new Error("La plantilla no contiene estilos de celda.");
  const entryStyle = Number(styleCount);
  const entryHeaderStyle = entryStyle + 1;
  const recordedHeaderStyle = entryStyle + 2;
  const dateEntryStyle = entryStyle + 3;
  const dateFormatId = Math.max(163, ...Array.from(styleXml.matchAll(/<numFmt numFmtId="(\d+)"/g), match => Number(match[1]))) + 1;
  const dateFormat = `<numFmt numFmtId="${dateFormatId}" formatCode="dd/mm/yyyy"/>`;
  const unlocked = (numFmtId: number) => `<xf numFmtId="${numFmtId}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyProtection="1"><protection locked="0"/></xf>`;
  const headerStyle = (fillId: number) => `<xf numFmtId="0" fontId="0" fillId="${fillId}" borderId="0" xfId="0" applyFill="1"/>`;
  const headerFill = (color: string) => `<fill><patternFill patternType="solid"><fgColor rgb="${color}"/><bgColor indexed="64"/></patternFill></fill>`;
  styles.content = Buffer.from(styleXml
    .replace(/<numFmts count="(\d+)">/, (_tag, count: string) => `<numFmts count="${Number(count) + 1}">${dateFormat}`)
    .replace(`<fills count="${fillCount}">`, `<fills count="${Number(fillCount) + 2}">`)
    .replace("</fills>", headerFill("FFDAF3E7") + headerFill("FFDCE8F5") + "</fills>")
    .replace(`<cellXfs count="${styleCount}">`, `<cellXfs count="${entryStyle + 4}">`)
    .replace("</cellXfs>", unlocked(0) + headerStyle(Number(fillCount)) + headerStyle(Number(fillCount) + 1) + unlocked(dateFormatId) + "</cellXfs>"));
  styles.size = styles.content.length;
  const sheetXml = Buffer.from(worksheet.content).toString("utf8");
  const editableColumns = columns.flatMap((column, index) => "editable" in column && column.editable ? [index] : []);
  const dateColumns = dateFields.map(name => XLSX.utils.decode_col(columnFor(`${name} por cargar`)));
  const withEditableCells = sheetXml.replace(/(<row r="(\d+)"[^>]*>)([\s\S]*?)<\/row>/g, (_original, open: string, row: string, cells: string) => {
    if (row === "1") {
      const headers = cells.replace(/<c r="([A-Z]+)1"/g, (address, col: string) =>
        `${address} s="${editableColumns.includes(XLSX.utils.decode_col(col)) ? entryHeaderStyle : recordedHeaderStyle}"`);
      return open + headers + "</row>";
    }
    const byColumn = new Map<number, string>();
    for (const cell of cells.matchAll(/<c r="([A-Z]+)\d+"[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g)) {
      byColumn.set(XLSX.utils.decode_col(cell[1]), cell[0]);
    }
    for (const col of editableColumns) {
      const style = dateColumns.includes(col) ? dateEntryStyle : entryStyle;
      byColumn.set(col, `<c r="${XLSX.utils.encode_col(col)}${row}" s="${style}"/>`);
    }
    return open + [...byColumn.entries()].sort(([a], [b]) => a - b).map(([, cell]) => cell).join("") + "</row>";
  });
  worksheet.content = Buffer.from(withEditableCells.replace("</sheetData>", '</sheetData><sheetProtection sheet="1"/>' + checks));
  worksheet.size = worksheet.content.length;
  return Buffer.from(XLSX.CFB.write(archive, { type: "buffer", fileType: "zip", compression: true }));
}

type Cell = string | number | Date | null | undefined;
const text = (value: Cell) => value == null ? "" : String(value).trim();
const dateText = (value: Cell) => value instanceof Date && Number.isFinite(value.getTime()) ? value.toISOString().slice(0, 10) : text(value);
const displayDate = (value: string) => value.replace(/^(\d{4})-(\d{2})-(\d{2})$/, "$3/$2/$1");
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
type Change = { field: string; before: string; after: string };

function workbookDate(raw: Cell, date1904: boolean) {
  let value = dateText(raw);
  if (typeof raw === "number") {
    const date = XLSX.SSF.parse_date_code(raw, { date1904 });
    if (!date) return null;
    value = [String(date.y).padStart(4, "0"), String(date.m).padStart(2, "0"), String(date.d).padStart(2, "0")].join("-");
  } else {
    const parts = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
    if (parts) value = `${parts[3]}-${parts[2].padStart(2, "0")}-${parts[1].padStart(2, "0")}`;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : null;
}

export function previewOkrWorkbook(file: Buffer, context: OkrWorkbookContext) {
  const { team, filters, options } = context;
  const { year } = filters;
  let book: XLSX.WorkBook;
  try { book = XLSX.read(file, { type: "buffer", cellDates: false, sheetRows: lastRow + 1 }); }
  catch { throw new BadRequestException("No se pudo leer el archivo Excel."); }
  const config = book.Sheets.Instrucciones;
  if (config?.B1?.v !== year || config?.B3?.v !== team.id) throw new BadRequestException("El año o el equipo del archivo difiere del seleccionado. Descarga una plantilla para esos filtros.");
  if (text(config.B13?.v) !== filters.cycle || text(config.B14?.v) !== filters.level || text(config.B15?.v) !== filters.status
    || text(config.B7?.v) !== filters.search) throw new BadRequestException("Usa los mismos filtros con los que descargaste el archivo.");
  const input = book.Sheets[sheetName];
  if (!input) throw new BadRequestException("Falta la hoja Carga.");
  const range = input["!fullref"] ?? input["!ref"];
  if (range && XLSX.utils.decode_range(range).e.r >= lastRow) throw new BadRequestException(`La hoja Carga admite ${rowLimit} filas de datos.`);
  const [fileHeaders, ...fileRows] = XLSX.utils.sheet_to_json<Cell[]>(input, { header: 1, defval: null, blankrows: true });
  const positions = fields.map((field, index) => {
    const position = fileHeaders?.indexOf(field.name) ?? -1;
    return position >= 0 ? position : fileHeaders?.indexOf(headers[index]) ?? -1;
  });
  if (positions.slice(0, 20).includes(-1)) throw new BadRequestException("Faltan columnas de Carga. Descarga la plantilla actual y copia los datos a sus columnas editables.");
  const rows = fileRows.map(row => positions.map(position => row[position]));
  const issues: { row: number; message: string }[] = [];
  const actions: { row: number; action: string; label: string; changes: Change[] }[] = [];
  const unchanged: { row: number; label: string }[] = [];
  const operations: OkrOperation[] = [];
  const existing = new Map(visibleObjectives(context).map(item => [objectiveLabel(item), item]));
  const newObjectives = new Map<string, { reference: string; name: string }>();
  const used = new Set<string>();
  const krIdentity = (objective: string, cycle: string, name: string) => JSON.stringify([objective, cycle, name.trim().toLowerCase()]);
  const identityCounts = new Map<string, number>();
  const countIdentity = (key: string, delta: number) => identityCounts.set(key, (identityCounts.get(key) ?? 0) + delta);
  const changedIdentities: { row: number; key: string }[] = [];
  for (const objective of context.objectives) {
    for (const kr of objective.keyResults) countIdentity(krIdentity(objective.id, kr.cycle.id, kr.keyResult), 1);
  }
  const catalog = (key: string, label: string) => options.catalogs[key]?.find(item => item.code === label || catalogLabel(item) === label);
  const active = catalog("ESTADO_REGISTRO_OBJETIVO", "ACTIVO");
  const level = catalog("NIVEL_OBJETIVO", team.strategicType);
  if (!active || !level) throw new BadRequestException("Falta la configuración de nivel o estado para este equipo.");

  for (const [index, row] of rows.entries()) {
    if (text(row[0]) !== newObjective) continue;
    const rowNumber = index + 2;
    const reference = referenceAt(rowNumber);
    const [name, areaLabel, typeLabel, parentLabel] = row.slice(6, 10).map(text);
    const area = catalog("AREA_ENFOQUE", areaLabel);
    const type = catalog("TIPO_OBJETIVO", typeLabel);
    const parent = options.corporateObjectives.find(item => item.year === year && item.focusAreaId === area?.id &&
      (item.sourceId === parentLabel || cleanLabel(`${item.sourceId} · ${item.objective}`.slice(0, 240)) === parentLabel));
    const duplicateName = (objective: { objective: string; focusArea: { id: string } }) =>
      objective.focusArea.id === area?.id && sameName(objective.objective, name);
    const report = (message: string) => issues.push({ row: rowNumber, message });
    const before = issues.length;
    if (!name) report("Indica el nombre del nuevo objetivo.");
    if (!area || !type) report("Selecciona el área y el tipo del nuevo objetivo.");
    if (team.strategicType === "PROGRAMA" && !parent) report("Selecciona un objetivo corporativo activo del mismo año y área.");
    if (team.strategicType === "NEGOCIO" && parentLabel) report("Deja vacío el objetivo corporativo para un objetivo de Negocio.");
    if (context.objectives.some(duplicateName) || operations.some(item => item.kind === "objective"
      && item.input.focusAreaId === area?.id && sameName(String(item.input.objective), name))) report("Ya existe un objetivo con ese nombre y área para el equipo.");
    if (before !== issues.length || !area || !type) continue;
    newObjectives.set(newLabel(reference, name), { reference, name });
    const data = { year, teamId: team.id, levelId: level.id, focusAreaId: area.id, typeId: type.id, recordStatusId: active.id, objective: name };
    if (parent) Object.assign(data, { corporateObjectiveId: parent.id });
    operations.push({ kind: "objective", reference, input: data });
    actions.push({ row: rowNumber, action: "Crear objetivo", label: name, changes: [] });
  }

  for (const [index, row] of rows.entries()) {
    const selected = text(row[0]);
    const selection = text(row[1]);
    const editing = row.slice(10).some(cell => text(cell) !== "");
    const definesObjective = row.slice(6, 10).some(cell => text(cell) !== "");
    if (!selected && !selection && !editing && !definesObjective) continue;
    const rowNumber = index + 2;
    const report = (message: string) => issues.push({ row: rowNumber, message });
    const before = issues.length;
    const objective = existing.get(selected);
    const fresh = newObjectives.get(selected === newObjective ? newLabel(referenceAt(rowNumber), text(row[6])) : selected);
    const targetName = objective?.objective ?? fresh?.name;
    if (!targetName) {
      if (selected !== newObjective) report("Selecciona un objetivo del equipo o define uno nuevo con «Nuevo objetivo».");
      continue;
    }
    if (selected !== newObjective && definesObjective) report("Completa los datos de objetivo nuevo únicamente en la fila donde eliges «Nuevo objetivo».");
    if (!selection && !editing) continue;
    const current = objective?.keyResults.find(item => krLabel(item) === selection);
    const name = text(row[10]) || current?.keyResult || "";
    const selectedFields = keyResultFields.map(field => {
      const label = text(row[field.index]);
      const option = label ? catalog(field.catalog, label) : undefined;
      if (label && !option) report(`Selecciona una opción válida para «${field.label}».`);
      return { ...field, option };
    });
    const [{ option: cycle }, { option: direction }] = selectedFields;
    const resultCycle = cycle ?? current?.cycle;
    const values: Input = {};
    const changes: Change[] = [];
    const recordChange = (field: string, label: string, previous: string | number | null | undefined, value: string | number,
      beforeText = String(previous ?? "—"), afterText = String(value)) => {
      if (previous === value) return;
      values[field] = value;
      changes.push({ field: label, before: beforeText, after: afterText });
    };
    if (selection === newKr) {
      if (!name || !cycle || !direction) report("Completa nombre, ciclo y sentido del KR nuevo.");
    } else if (!current) report("Selecciona un KR del objetivo y ciclo elegidos o «Nuevo KR».");
    if (cycle && filters.cycle && cycle.id !== filters.cycle) report("Selecciona el ciclo indicado en los filtros. Para cambiar de ciclo, descarga la plantilla sin filtrar por ciclo.");
    if (!current && selection !== newKr) continue;

    const previousOptions = [current?.cycle, current?.direction, current?.unit, current?.resultStatus, current?.recordStatus];
    for (const [index, { field, label, option }] of selectedFields.entries()) {
      if (!option) continue;
      const previous = previousOptions[index];
      recordChange(field, label, previous?.id, option.id, previous?.name ?? "—", option.name);
    }
    if (current && text(row[10])) recordChange("keyResult", "Nombre del KR", current.keyResult, name);
    for (const [i, field] of measurements.entries()) {
      const raw = row[14 + i];
      if (text(raw) === "") continue;
      const label = headers[14 + i];
      if (field === "baselineDate" || field === "cutoffDate") {
        const value = workbookDate(raw, book.Workbook?.WBProps?.date1904 === true);
        if (!value) {
          report(`${label}: escribe una fecha válida en DD/MM/AAAA, por ejemplo 30/06/2026.`);
          continue;
        }
        const previous = dateText(current?.[field]);
        recordChange(field, label, previous || null, value, displayDate(previous) || "—", displayDate(value));
      } else {
        const value = Number(text(raw).replace(",", "."));
        if (!Number.isFinite(value) || Math.abs(value) >= 1e14 || Number(value.toFixed(6)) !== value) {
          report(`${label} tiene un valor inválido.`);
          continue;
        }
        recordChange(field, label, current?.[field], value);
      }
    }
    if (issues.length !== before || !resultCycle) continue;
    const label = `${targetName} · ${name} (${resultCycle.name})`;
    if (current && !changes.length) {
      unchanged.push({ row: rowNumber, label });
      continue;
    }
    const objectiveKey = objective?.id ?? fresh!.reference;
    const key = krIdentity(objectiveKey, resultCycle.id, name);
    if (current) {
      if (used.has(current.id)) { report("Este KR ya tiene cambios en otra fila del archivo."); continue; }
      used.add(current.id);
      const oldKey = krIdentity(objectiveKey, current.cycle.id, current.keyResult);
      if (oldKey !== key) {
        countIdentity(oldKey, -1);
        countIdentity(key, 1);
        changedIdentities.push({ row: rowNumber, key });
      }
      operations.push({ kind: "updateKr", id: current.id, input: values });
    } else {
      countIdentity(key, 1);
      changedIdentities.push({ row: rowNumber, key });
      const data = { keyResult: name, recordStatusId: active.id, ...values };
      operations.push({ kind: "newKr", objectiveId: objective?.id, reference: fresh?.reference, input: data });
    }
    actions.push({ row: rowNumber, action: current ? "Actualizar KR" : "Crear KR", label, changes });
  }
  for (const { row, key } of changedIdentities) {
    if ((identityCounts.get(key) ?? 0) > 1) issues.push({ row, message: "Ya hay un KR con ese nombre y ciclo para el objetivo." });
  }
  return { year, actions, unchanged, issues, operations };
}
