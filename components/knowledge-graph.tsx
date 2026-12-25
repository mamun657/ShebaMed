"use client";

import {
  Background,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import {
  Activity,
  ArrowUpRight,
  FileText,
  Filter,
  Network,
  RefreshCw,
  Search,
  ShieldCheck,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { api, ApiError } from "@/lib/client-api";
import { formatReportDate } from "@/lib/record-dates";
import { originalFileUrl } from "@/lib/original-file";

const verificationValues = [
  "OCR_EXTRACTED",
  "AI_EXTRACTED",
  "PATIENT_CONFIRMED",
  "CLINICIAN_VERIFIED",
  "CLINICIAN_AUTHORED",
  "UNREVIEWED",
] as const;
const nodeTypeValues = [
  "PATIENT",
  "DIAGNOSIS",
  "SYMPTOM",
  "MEDICATION",
  "LAB_TEST",
  "BIOMARKER",
  "OBSERVATION",
  "PRESCRIPTION",
  "MEDICAL_DOCUMENT",
  "ENCOUNTER",
] as const;
const relationshipValues = [
  "HAS_DIAGNOSIS",
  "HAS_SYMPTOM",
  "HAS_MEDICATION",
  "HAS_OBSERVATION",
  "HAS_REPORT",
  "CONTAINS_RESULT",
  "PRESCRIBED_FOR",
  "RELATED_TO",
  "MEASURED_BY",
  "OBSERVED_DURING",
] as const;
const graphNodeSchema = z.object({
  id: z.string().min(1),
  type: z.enum(nodeTypeValues),
  value: z.string().min(1),
  verificationStatus: z.enum(verificationValues),
  sourceDocumentId: z.string().regex(/^[a-f\d]{24}$/i),
  sourcePage: z.number().int().positive().nullable(),
  confidence: z.number().min(0).max(1).nullable(),
  extractionMethod: z.enum([
    "OCR_STRUCTURED_EXTRACTION",
    "GROQ_STRUCTURED_EXTRACTION",
    "PATIENT_REVIEW",
    "CLINICIAN_AUTHORED",
  ]),
});
const graphEdgeSchema = z.object({
  id: z.string().min(1),
  type: z.enum(relationshipValues),
  fromNodeId: z.string().min(1),
  toNodeId: z.string().min(1),
  verificationStatus: z.enum(verificationValues),
  sourceDocumentId: z.string().regex(/^[a-f\d]{24}$/i),
  sourcePage: z.number().int().positive().nullable(),
  confidence: z.number().min(0).max(1).nullable(),
});
const graphSourceSchema = z.object({
  id: z.string().regex(/^[a-f\d]{24}$/i),
  filename: z.string(),
  reportDate: z.string().datetime().nullable(),
  verification: z.string(),
  category: z.string(),
  hasOriginalFile: z.boolean(),
  recordUrl: z.string().regex(/^\/patient\/records\/[a-f\d]{24}$/i),
});
const graphPageSchema = z.object({
  nodes: z.array(graphNodeSchema),
  edges: z.array(graphEdgeSchema),
  sources: z.array(graphSourceSchema),
  nextOffset: z.number().int().nonnegative().nullable(),
  truncated: z.boolean(),
});

type GraphNodeRecord = z.infer<typeof graphNodeSchema>;
type GraphEdgeRecord = z.infer<typeof graphEdgeSchema>;
type GraphSource = z.infer<typeof graphSourceSchema>;
type NodeKind = GraphNodeRecord["type"];
type VerificationStatus = GraphNodeRecord["verificationStatus"];
type GraphData = {
  nodes: GraphNodeRecord[];
  edges: GraphEdgeRecord[];
  sources: GraphSource[];
  truncated: boolean;
};
type GraphNodeData = {
  kind: NodeKind;
  label: string;
  verificationStatus: VerificationStatus | null;
  sourceDocumentId: string | null;
  sourceDocumentIds: string[];
  sourcePage: number | null;
  confidence: number | null;
  isSelected: boolean;
  onSelect: (id: string) => void;
};
type FlowNode = Node<GraphNodeData, "medicalGraph">;
type FlowEdge = Edge;

const graphNodeColors: Record<NodeKind, string> = {
  PATIENT: "#188568",
  DIAGNOSIS: "#7554c8",
  SYMPTOM: "#c37618",
  MEDICATION: "#188568",
  LAB_TEST: "#3478bc",
  BIOMARKER: "#4579c2",
  OBSERVATION: "#3478bc",
  PRESCRIPTION: "#168a8a",
  MEDICAL_DOCUMENT: "#65758b",
  ENCOUNTER: "#9b5b79",
};

const filterGroups = [
  {
    id: "conditions",
    label: "Conditions & symptoms",
    types: ["DIAGNOSIS", "SYMPTOM"] as NodeKind[],
  },
  {
    id: "treatments",
    label: "Medications",
    types: ["MEDICATION", "PRESCRIPTION"] as NodeKind[],
  },
  {
    id: "tests",
    label: "Tests & observations",
    types: ["LAB_TEST", "BIOMARKER", "OBSERVATION"] as NodeKind[],
  },
  {
    id: "records",
    label: "Records & encounters",
    types: ["MEDICAL_DOCUMENT", "ENCOUNTER"] as NodeKind[],
  },
] as const;

const verificationLabels: Record<VerificationStatus, string> = {
  OCR_EXTRACTED: "OCR extracted",
  AI_EXTRACTED: "AI extracted · not clinician verified",
  PATIENT_CONFIRMED: "Patient confirmed",
  CLINICIAN_VERIFIED: "Clinician verified",
  CLINICIAN_AUTHORED: "Clinician authored",
  UNREVIEWED: "Unreviewed",
};
const maxInteractiveNodes = 500;
const maxInteractiveEdges = 1000;

function humanize(value: string) {
  return value
    .toLocaleLowerCase()
    .split("_")
    .map((part) => part.charAt(0).toLocaleUpperCase() + part.slice(1))
    .join(" ");
}

function nodeColumn(kind: NodeKind) {
  if (kind === "PATIENT") return 0;
  if (kind === "MEDICAL_DOCUMENT" || kind === "ENCOUNTER") return 1;
  if (kind === "LAB_TEST" || kind === "BIOMARKER") return 3;
  return 2;
}

function KnowledgeGraphNode({ id, data, selected }: NodeProps<FlowNode>) {
  return (
    <div
      className={`knowledge-graph-node knowledge-graph-node--${data.kind.toLocaleLowerCase()}${data.isSelected || selected ? " is-selected" : ""}`}
      role="button"
      tabIndex={0}
      aria-label={`${data.label}, ${humanize(data.kind)}, ${
        data.verificationStatus
          ? verificationLabels[data.verificationStatus]
          : "authenticated patient"
      }`}
      aria-pressed={data.isSelected || selected}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          data.onSelect(id);
        }
      }}
    >
      <Handle type="target" position={Position.Left} />
      <span className="knowledge-graph-node-type">{humanize(data.kind)}</span>
      <strong title={data.label}>{data.label}</strong>
      <span className="knowledge-graph-node-status">
        {data.verificationStatus
          ? verificationLabels[data.verificationStatus]
          : "Authenticated patient"}
      </span>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

const nodeTypes = { medicalGraph: KnowledgeGraphNode };

function getGraphFlowElements(
  graph: GraphData,
  activeGroups: Set<string>,
  search: string,
  selectedNodeId: string | null,
  selectedEdgeId: string | null,
  onSelect: (id: string) => void,
) {
  const sourceById = new Map(graph.sources.map((source) => [source.id, source]));
  const storedPatientNodes = graph.nodes.filter((node) => node.type === "PATIENT");
  const patientNodeId = storedPatientNodes.length ? "patient-graph-center" : null;
  const aliases = new Map(
    storedPatientNodes.map((node) => [node.id, patientNodeId!]),
  );
  const patientSourceIds = [
    ...new Set(storedPatientNodes.map((node) => node.sourceDocumentId)),
  ];
  const nodes: FlowNode[] = [];

  if (patientNodeId) {
    nodes.push({
      id: patientNodeId,
      type: "medicalGraph",
      position: { x: 0, y: 0 },
      data: {
        kind: "PATIENT",
        label: "My medical history",
        verificationStatus: null,
        sourceDocumentId: null,
        sourceDocumentIds: patientSourceIds,
        sourcePage: null,
        confidence: null,
        isSelected: selectedNodeId === patientNodeId,
        onSelect,
      },
    });
  }

  for (const node of graph.nodes) {
    if (node.type === "PATIENT") continue;
    const source = sourceById.get(node.sourceDocumentId);
    nodes.push({
      id: node.id,
      type: "medicalGraph",
      position: { x: 0, y: 0 },
      data: {
        kind: node.type,
        label: node.value,
        verificationStatus: node.verificationStatus,
        sourceDocumentId: node.sourceDocumentId,
        sourceDocumentIds: [node.sourceDocumentId],
        sourcePage: node.sourcePage,
        confidence: node.confidence,
        isSelected: selectedNodeId === node.id,
        onSelect,
      },
    });
    if (source) aliases.set(node.id, node.id);
  }

  const allNodesById = new Map(nodes.map((node) => [node.id, node]));
  const patientCenter = patientNodeId
    ? allNodesById.get(patientNodeId)
    : undefined;
  if (patientCenter)
    for (const node of storedPatientNodes)
      allNodesById.set(node.id, patientCenter);
  const groupsForType = new Map<NodeKind, string>();
  for (const group of filterGroups)
    for (const kind of group.types) groupsForType.set(kind, group.id);
  const normalizedSearch = search.normalize("NFKC").trim().toLocaleLowerCase();
  const visibleNodeIds = new Set(
    nodes
      .filter((node) => {
        if (node.data.kind === "PATIENT") return true;
        const group = groupsForType.get(node.data.kind);
        if (group && !activeGroups.has(group)) return false;
        if (!normalizedSearch) return true;
        const source = node.data.sourceDocumentId
          ? sourceById.get(node.data.sourceDocumentId)
          : undefined;
        return [
          node.data.label,
          node.data.kind,
          node.data.verificationStatus ?? "",
          source?.filename ?? "",
          source?.category ?? "",
        ].some((value) =>
          value.normalize("NFKC").toLocaleLowerCase().includes(normalizedSearch),
        );
      })
      .map((node) => node.id),
  );

  const positionedNodes = nodes.map((node) => {
    if (node.id === patientNodeId) return node;
    const column = nodeColumn(node.data.kind);
    return { ...node, position: { x: column * 350, y: 0 } };
  });
  const byColumn = new Map<number, FlowNode[]>();
  for (const node of positionedNodes) {
    if (node.id === patientNodeId) continue;
    const column = nodeColumn(node.data.kind);
    const columnNodes = byColumn.get(column) ?? [];
    columnNodes.push(node);
    byColumn.set(column, columnNodes);
  }
  for (const [column, columnNodes] of byColumn) {
    columnNodes.sort((a, b) => {
      const sourceA = a.data.sourceDocumentId
        ? sourceById.get(a.data.sourceDocumentId)?.filename ?? ""
        : "";
      const sourceB = b.data.sourceDocumentId
        ? sourceById.get(b.data.sourceDocumentId)?.filename ?? ""
        : "";
      return sourceA.localeCompare(sourceB) || a.data.label.localeCompare(b.data.label);
    });
    const firstY = -((columnNodes.length - 1) * 150) / 2;
    columnNodes.forEach((node, index) => {
      node.position = { x: column * 350, y: firstY + index * 150 };
    });
  }

  const edges: FlowEdge[] = graph.edges.flatMap((edge) => {
    const source = aliases.get(edge.fromNodeId) ?? edge.fromNodeId;
    const target = aliases.get(edge.toNodeId) ?? edge.toNodeId;
    if (
      source === target ||
      !allNodesById.has(source) ||
      !allNodesById.has(target)
    )
      return [];
    const active =
      selectedEdgeId === edge.id ||
      selectedNodeId === source ||
      selectedNodeId === target;
    return [
      {
        id: edge.id,
        source,
        target,
        type: "smoothstep",
        label: humanize(edge.type),
        markerEnd: { type: MarkerType.ArrowClosed, color: active ? "#d97706" : "#94a3b8" },
        labelBgStyle: { fill: "var(--bg)" },
        labelStyle: { fill: "var(--muted-strong)", fontSize: 11 },
        className: `${active ? "is-highlighted" : ""}${
          (selectedNodeId || selectedEdgeId) && !active ? " is-dimmed" : ""
        }`,
        style: {
          stroke: active ? "#d97706" : "#94a3b8",
          strokeWidth: active ? 2.5 : 1.4,
        },
      },
    ];
  });

  return {
    nodes: positionedNodes.filter((node) => visibleNodeIds.has(node.id)),
    edges: edges.filter(
      (edge) =>
        visibleNodeIds.has(edge.source) && visibleNodeIds.has(edge.target),
    ),
    allNodesById,
  };
}

function FitGraphButton() {
  const { fitView } = useReactFlow<FlowNode, FlowEdge>();
  return (
    <button
      className="knowledge-graph-fit"
      type="button"
      onClick={() => void fitView({ padding: 0.22, duration: 300 })}
    >
      Fit graph to screen
    </button>
  );
}

function GraphCanvas({
  nodes,
  edges,
  onNodeClick,
  onEdgeClick,
}: {
  nodes: FlowNode[];
  edges: FlowEdge[];
  onNodeClick: (id: string) => void;
  onEdgeClick: (id: string) => void;
}) {
  const [flowNodes, setFlowNodes, onNodesChange] = useNodesState<FlowNode>([]);
  const [flowEdges, setFlowEdges, onEdgesChange] = useEdgesState<FlowEdge>([]);
  const { fitView } = useReactFlow<FlowNode, FlowEdge>();

  useEffect(() => {
    setFlowNodes((currentNodes) => {
      const currentById = new Map(currentNodes.map((node) => [node.id, node]));
      return nodes.map((node) => {
        const current = currentById.get(node.id);
        return current ? { ...node, position: current.position } : node;
      });
    });
  }, [nodes, setFlowNodes]);
  useEffect(() => setFlowEdges(edges), [edges, setFlowEdges]);
  useEffect(() => {
    if (!nodes.length) return;
    const frame = requestAnimationFrame(() => {
      void fitView({ padding: 0.22, duration: 300 });
    });
    return () => cancelAnimationFrame(frame);
  }, [fitView, nodes.length]);

  return (
    <div className="knowledge-graph-canvas">
      <FitGraphButton />
      <ReactFlow
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeClick={(_, node) => onNodeClick(node.id)}
        onEdgeClick={(_, edge) => onEdgeClick(edge.id)}
        nodesConnectable={false}
        fitView
        minZoom={0.12}
        maxZoom={1.8}
        fitViewOptions={{ padding: 0.22 }}
        aria-label="Interactive medical knowledge graph"
      >
        <Background color="#94a3b8" gap={24} size={1} />
        <Controls aria-label="Graph zoom and pan controls" />
        <MiniMap
          ariaLabel="Medical graph overview"
          pannable
          zoomable
          nodeColor={(node) => graphNodeColors[node.data.kind as NodeKind]}
        />
      </ReactFlow>
    </div>
  );
}

function SourceActions({
  source,
  page,
}: {
  source: GraphSource | undefined;
  page: number | null;
}) {
  if (!source) return null;
  return (
    <div className="knowledge-graph-source-actions">
      <a className="button primary" href={source.recordUrl}>
        <FileText size={15} /> Open medical record
      </a>
      {source.hasOriginalFile && (
        <a
          className="button outline"
          href={`${originalFileUrl(source.id, true)}${page ? `#page=${page}` : ""}`}
          target="_blank"
          rel="noreferrer"
        >
          Open original report <ArrowUpRight size={15} />
        </a>
      )}
    </div>
  );
}

function KnowledgeGraphDetails({
  selectedNode,
  selectedEdge,
  allNodesById,
  edges,
  sourceById,
  onSelectNode,
}: {
  selectedNode: FlowNode | undefined;
  selectedEdge: GraphEdgeRecord | undefined;
  allNodesById: Map<string, FlowNode>;
  edges: GraphEdgeRecord[];
  sourceById: Map<string, GraphSource>;
  onSelectNode: (id: string) => void;
}) {
  if (selectedEdge) {
    const from = allNodesById.get(selectedEdge.fromNodeId);
    const to = allNodesById.get(selectedEdge.toNodeId);
    const source = sourceById.get(selectedEdge.sourceDocumentId);
    return (
      <aside className="knowledge-graph-details" aria-label="Relationship details">
        <div className="knowledge-graph-detail-heading">
          <Network size={18} />
          <h3>Relationship</h3>
        </div>
        <strong className="knowledge-graph-detail-title">
          {humanize(selectedEdge.type)}
        </strong>
        <p className="knowledge-graph-relationship-path">
          {from?.data.label ?? "Source entity"} <span aria-hidden="true">→</span>{" "}
          {to?.data.label ?? "Connected entity"}
        </p>
        <dl className="knowledge-graph-detail-list">
          <dt>Verification</dt>
          <dd>{verificationLabels[selectedEdge.verificationStatus]}</dd>
          <dt>Source document</dt>
          <dd>{source?.filename ?? "Unavailable"}</dd>
          <dt>Original page</dt>
          <dd>{selectedEdge.sourcePage ?? "Not specified"}</dd>
        </dl>
        <SourceActions source={source} page={selectedEdge.sourcePage} />
      </aside>
    );
  }

  if (!selectedNode)
    return (
      <aside className="knowledge-graph-details" aria-label="Node details">
        <div className="knowledge-graph-detail-heading">
          <Activity size={18} />
          <h3>Entity details</h3>
        </div>
        <div className="knowledge-graph-detail-empty">
          <Network size={24} />
          <p>Select a node to review its provenance and connected entities.</p>
        </div>
      </aside>
    );

  const isPatient = selectedNode.data.kind === "PATIENT";
  const sourceIds = selectedNode.data.sourceDocumentIds;
  const source = selectedNode.data.sourceDocumentId
    ? sourceById.get(selectedNode.data.sourceDocumentId)
    : undefined;
  const connections = edges.flatMap((edge) => {
    const isPatientReport =
      isPatient &&
      edge.type === "HAS_REPORT" &&
      sourceIds.includes(edge.sourceDocumentId);
    if (
      !isPatientReport &&
      edge.fromNodeId !== selectedNode.id &&
      edge.toNodeId !== selectedNode.id
    )
      return [];
    const from = allNodesById.get(edge.fromNodeId);
    const to = allNodesById.get(edge.toNodeId);
    const other = isPatientReport
      ? to
      : edge.fromNodeId === selectedNode.id
        ? to
        : from;
    return other ? [{ edge, other }] : [];
  });
  const uniqueConnections = [
    ...new Map(
      connections.map(({ edge, other }) => [
        `${edge.id}:${other.id}`,
        { edge, other },
      ]),
    ).values(),
  ];
  const sources = isPatient
    ? sourceIds.flatMap((id) => {
        const entry = sourceById.get(id);
        return entry ? [entry] : [];
      })
    : source
      ? [source]
      : [];

  return (
    <aside className="knowledge-graph-details" aria-label="Node details">
      <div className="knowledge-graph-detail-heading">
        <Activity size={18} />
        <h3>Entity details</h3>
      </div>
      <span className="knowledge-graph-detail-type">
        {humanize(selectedNode.data.kind)}
      </span>
      <strong className="knowledge-graph-detail-title">
        {selectedNode.data.label}
      </strong>
      <dl className="knowledge-graph-detail-list">
        <dt>Verification</dt>
        <dd>
          {isPatient
            ? "Identity supplied by your authenticated session"
            : selectedNode.data.verificationStatus
              ? verificationLabels[selectedNode.data.verificationStatus]
              : "Not available"}
        </dd>
        {!isPatient && (
          <>
            <dt>Source document</dt>
            <dd>{source?.filename ?? "Unavailable"}</dd>
            <dt>Original page</dt>
            <dd>{selectedNode.data.sourcePage ?? "Not specified"}</dd>
            <dt>Relevant date</dt>
            <dd>
              {source?.reportDate
                ? formatReportDate(source.reportDate) ?? "Not available"
                : "Not available"}
            </dd>
            <dt>Confidence</dt>
            <dd>
              {selectedNode.data.confidence === null
                ? "Not recorded"
                : `${Math.round(selectedNode.data.confidence * 100)}%`}
            </dd>
          </>
        )}
      </dl>
      {sources.map((entry) => (
        <SourceActions
          key={entry.id}
          source={entry}
          page={selectedNode.data.sourcePage}
        />
      ))}
      <section className="knowledge-graph-connections">
        <h4>Connected entities ({uniqueConnections.length})</h4>
        {uniqueConnections.length ? (
          <ul>
            {uniqueConnections.map(({ edge, other }) => (
              <li key={`${edge.id}:${other.id}`}>
                <button
                  type="button"
                  onClick={() => onSelectNode(other.id)}
                  aria-label={`Select ${other.data.label}, connected by ${humanize(edge.type)}`}
                >
                  <span>{humanize(edge.type)}</span>
                  <strong>{other.data.label}</strong>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p>No connected entities are available in this graph.</p>
        )}
      </section>
    </aside>
  );
}

export function KnowledgeGraph({
  onSessionExpired,
}: {
  onSessionExpired: () => void;
}) {
  const [graph, setGraph] = useState<GraphData>({
    nodes: [],
    edges: [],
    sources: [],
    truncated: false,
  });
  const [loading, setLoading] = useState(true);
  const [loadedSourceCount, setLoadedSourceCount] = useState(0);
  const [error, setError] = useState("");
  const [retryKey, setRetryKey] = useState(0);
  const [search, setSearch] = useState("");
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const [activeGroups, setActiveGroups] = useState<Set<string>>(
    () => new Set(filterGroups.map((group) => group.id)),
  );
  const onSessionExpiredRef = useRef(onSessionExpired);
  useEffect(() => {
    onSessionExpiredRef.current = onSessionExpired;
  }, [onSessionExpired]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    async function loadGraph() {
      setLoading(true);
      setError("");
      setLoadedSourceCount(0);
      const nodes = new Map<string, GraphNodeRecord>();
      const edges = new Map<string, GraphEdgeRecord>();
      const sources = new Map<string, GraphSource>();
      const offsets = new Set<number>();
      let offset: number | null = 0;
      let pageCount = 0;
      let truncated = false;
      let interactiveLimitReached = false;
      try {
        while (offset !== null) {
          if (offsets.has(offset) || pageCount >= 1000)
            throw new Error("The graph returned an invalid pagination sequence.");
          offsets.add(offset);
          pageCount += 1;
          const result = await api(
            `medical-graph?offset=${offset}`,
            "GET",
            undefined,
            controller.signal,
          );
          const page = graphPageSchema.parse(result);
          for (const node of page.nodes) {
            if (!nodes.has(node.id) && nodes.size >= maxInteractiveNodes) {
              interactiveLimitReached = true;
              break;
            }
            nodes.set(node.id, node);
          }
          for (const edge of page.edges) {
            if (!edges.has(edge.id) && edges.size >= maxInteractiveEdges) {
              interactiveLimitReached = true;
              break;
            }
            edges.set(edge.id, edge);
          }
          for (const source of page.sources) sources.set(source.id, source);
          truncated ||= page.truncated;
          offset = page.nextOffset;
          if (
            interactiveLimitReached ||
            (offset !== null &&
              (nodes.size >= maxInteractiveNodes ||
                edges.size >= maxInteractiveEdges))
          ) {
            truncated = true;
            break;
          }
          if (active) setLoadedSourceCount(sources.size);
        }
        if (active)
          setGraph({
            nodes: [...nodes.values()],
            edges: [...edges.values()],
            sources: [...sources.values()],
            truncated,
          });
      } catch (loadError) {
        if (!active || controller.signal.aborted) return;
        if (loadError instanceof ApiError && loadError.status === 401)
          onSessionExpiredRef.current();
        setError(
          loadError instanceof ApiError
            ? loadError.message
            : "The graph data could not be validated. Please try again.",
        );
      } finally {
        if (active && !controller.signal.aborted) setLoading(false);
      }
    }
    void loadGraph();
    return () => {
      active = false;
      controller.abort();
    };
  }, [retryKey]);

  const sourceById = useMemo(
    () => new Map(graph.sources.map((source) => [source.id, source])),
    [graph.sources],
  );
  const selectNode = useCallback((id: string) => {
    setSelectedNodeId(id);
    setSelectedEdgeId(null);
  }, []);
  const { nodes: visibleNodes, edges: visibleEdges, allNodesById } =
    useMemo(
      () =>
        getGraphFlowElements(
          graph,
          activeGroups,
          search,
          selectedNodeId,
          selectedEdgeId,
          selectNode,
        ),
      [
        activeGroups,
        graph,
        search,
        selectedEdgeId,
        selectedNodeId,
        selectNode,
      ],
    );
  const selectedNode = allNodesById.get(selectedNodeId ?? "");
  const selectedEdge = graph.edges.find((edge) => edge.id === selectedEdgeId);

  const toggleGroup = (groupId: string) => {
    setActiveGroups((current) => {
      const next = new Set(current);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };
  const clearFilters = () => {
    setSearch("");
    setActiveGroups(new Set(filterGroups.map((group) => group.id)));
  };
  const retry = () => setRetryKey((current) => current + 1);
  const graphIsEmpty = !graph.nodes.length && !loading && !error;

  return (
    <section className="knowledge-graph-page" aria-labelledby="knowledge-graph-title">
      <header className="knowledge-graph-header">
        <div>
          <span className="knowledge-graph-eyebrow">
            <Network size={15} /> Patient-owned data
          </span>
          <h2 id="knowledge-graph-title">Medical knowledge graph</h2>
          <p>
            Explore verified relationships from your processed medical records.
            Each entity keeps its original source and verification status.
          </p>
        </div>
        {!loading && !error && !graphIsEmpty && (
          <div className="knowledge-graph-counts" aria-live="polite">
            <span>{graph.nodes.length} entities</span>
            <span>{graph.edges.length} relationships</span>
          </div>
        )}
      </header>

      {loading && (
        <div className="knowledge-graph-loading" role="status">
          <RefreshCw size={18} className="knowledge-graph-spinner" />
          <span>
            {loadedSourceCount
              ? `Loading graph data from ${loadedSourceCount} source records…`
              : "Loading your verified graph data…"}
          </span>
        </div>
      )}

      {error && !loading && (
        <div className="knowledge-graph-message is-error" role="alert">
          <p>{error}</p>
          <button type="button" onClick={retry}>
            <RefreshCw size={15} /> Try again
          </button>
        </div>
      )}

      {graphIsEmpty && (
        <div className="knowledge-graph-empty" role="status">
          <span className="knowledge-graph-empty-icon">
            <Network size={28} />
          </span>
          <h3>No verified graph data is available yet</h3>
          <p>
            Graph relationships appear after eligible medical records are
            processed and reviewed. AI-extracted details remain clearly marked
            and are never presented as clinician-verified.
          </p>
        </div>
      )}

      {!loading && !error && !graphIsEmpty && (
        <>
          {graph.truncated && (
            <div className="knowledge-graph-message is-warning" role="status">
              This graph exceeds the interactive view limit. Only a subset is
              shown; displayed entities still link to their source records.
            </div>
          )}
          <div className="knowledge-graph-toolbar">
            <label className="knowledge-graph-search">
              <Search size={16} aria-hidden="true" />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search entities or source records"
                aria-label="Search graph entities or source records"
              />
            </label>
            <button
              type="button"
              className="knowledge-graph-filter-toggle"
              aria-expanded={filtersExpanded}
              onClick={() => setFiltersExpanded((expanded) => !expanded)}
            >
              <Filter size={16} />
              Filters
              <span>{activeGroups.size}/4</span>
            </button>
            <button
              type="button"
              className="knowledge-graph-clear"
              onClick={clearFilters}
            >
              Clear filters
            </button>
          </div>

          <div className="knowledge-graph-layout">
            <aside
              className={`knowledge-graph-filters${filtersExpanded ? " is-expanded" : ""}`}
              aria-label="Graph filters and legend"
            >
              <div className="knowledge-graph-filter-heading">
                <Filter size={17} />
                <h3>Filter graph</h3>
              </div>
              <fieldset>
                <legend>Show categories</legend>
                {filterGroups.map((group) => (
                  <label className="knowledge-graph-filter-option" key={group.id}>
                    <input
                      type="checkbox"
                      checked={activeGroups.has(group.id)}
                      onChange={() => toggleGroup(group.id)}
                    />
                    <span>{group.label}</span>
                  </label>
                ))}
              </fieldset>
              <div className="knowledge-graph-legend">
                <h4>Node types</h4>
                {Object.entries(graphNodeColors)
                  .filter(([kind]) => kind !== "PATIENT")
                  .map(([kind, color]) => (
                    <span key={kind}>
                      <i style={{ backgroundColor: color }} aria-hidden="true" />
                      {humanize(kind)}
                    </span>
                  ))}
              </div>
              <div className="knowledge-graph-trust">
                <ShieldCheck size={16} />
                <p>
                  Patient confirmations and clinician verification are shown
                  separately.
                </p>
              </div>
            </aside>

            <section
              className="knowledge-graph-visualization"
              aria-label="Medical graph visualization"
            >
              {!visibleNodes.length ? (
                <div className="knowledge-graph-no-results">
                  <Search size={22} />
                  <p>No entities match the current search and filters.</p>
                  <button type="button" onClick={clearFilters}>
                    Clear filters
                  </button>
                </div>
              ) : (
                <ReactFlowProvider>
                  <GraphCanvas
                    nodes={visibleNodes}
                    edges={visibleEdges}
                    onNodeClick={selectNode}
                    onEdgeClick={(id) => {
                      setSelectedEdgeId(id);
                      setSelectedNodeId(null);
                    }}
                  />
                </ReactFlowProvider>
              )}
            </section>

            <KnowledgeGraphDetails
              selectedNode={selectedNode}
              selectedEdge={selectedEdge}
              allNodesById={allNodesById}
              edges={graph.edges}
              sourceById={sourceById}
              onSelectNode={selectNode}
            />
          </div>
        </>
      )}
    </section>
  );
}
