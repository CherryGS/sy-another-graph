import {
  Dictionary,
  makeVector,
  Table,
  tableFromArrays,
  tableToIPC,
  Uint8,
  Uint32,
  vectorFromArray,
  Utf8,
} from "apache-arrow";
import { EDGE_COLORS, type GraphColumns, type GraphIPC } from "./preparation-protocol";

const HTML_ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Worker-only CPU work. Cancellation terminates the worker instead of queuing behind encoding. */
export function encodeGraph(columns: GraphColumns): GraphIPC {
  const started = performance.now();
  const { points: input, links: edges } = columns;
  const index = Uint32Array.from({ length: input.id.length }, (_, position) => position);
  const labelWeight = input.degree.slice();
  let maximumDegree = 0;
  for (const value of input.degree) maximumDegree = Math.max(maximumDegree, value);
  for (const position of input.accentedIndices) labelWeight[position] += maximumDegree + 1;
  const points = tableFromArrays({
    id: input.id,
    // Even sanitized HTML labels can issue network requests; preserve titles as literal text.
    label: input.label.map((label) =>
      label.replace(/[&<>"']/g, (character) => HTML_ENTITIES[character]),
    ),
    notebook: input.notebook,
    color: input.color,
    branchColor: input.branchColor,
    degreeColor: input.degreeColor,
    typeColor: input.typeColor,
    index,
    degree: input.degree,
    labelWeight,
  });
  const { source, target, color } = linkStrings(input.id, edges);
  const links = new Table({
    source,
    target,
    sourceIndex: vectorFromArray(edges.sourceIndex),
    targetIndex: vectorFromArray(edges.targetIndex),
    color,
    weight: vectorFromArray(edges.weight),
    width: vectorFromArray(edges.width),
    style: vectorFromArray(edges.style),
  });
  return {
    points: tableToIPC(points, "stream"),
    links: tableToIPC(links, "stream"),
    encodingMs: performance.now() - started,
  };
}

function linkStrings(ids: string[], edges: GraphColumns["links"]) {
  // Avoid dictionary metadata on tiny graphs and sending every isolated ID on sparse ones.
  if (edges.sourceIndex.length < 128 || edges.sourceIndex.length < ids.length) {
    const endpoint = (indices: Uint32Array) =>
      vectorFromArray(
        Array.from(indices, (index) => ids[index]),
        new Utf8(),
      );
    return {
      source: endpoint(edges.sourceIndex),
      target: endpoint(edges.targetIndex),
      color: vectorFromArray(
        Array.from(edges.colorIndex, (index) => EDGE_COLORS[index]),
        new Utf8(),
      ),
    };
  }

  // Dense indices already address these strings. Share one IPC dictionary across both endpoints.
  const dictionary = vectorFromArray(ids, new Utf8());
  const type = new Dictionary(new Utf8(), new Uint32());
  return {
    source: makeVector({ type, data: edges.sourceIndex, dictionary }),
    target: makeVector({ type, data: edges.targetIndex, dictionary }),
    color: makeVector({
      type: new Dictionary(new Utf8(), new Uint8()),
      data: edges.colorIndex,
      dictionary: vectorFromArray(EDGE_COLORS, new Utf8()),
    }),
  };
}
