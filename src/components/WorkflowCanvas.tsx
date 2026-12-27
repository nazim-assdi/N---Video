import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  FolderOpen,
  Minus,
  Play,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  AspectRatio,
  AtmosphereEffect,
  CameraMotion,
  ColorGrade,
  ImageStyle,
  MediaAsset,
  NodeKind,
  SocketType,
  WorkflowDocument,
  WorkflowEdge,
  WorkflowNode,
} from '../types/studio';
import {
  canConnectSockets,
  createsCycle,
  exportWorkflowToJson,
  getTopologicalOrder,
  importWorkflowFromJson,
  NODE_DEFINITIONS,
  SOCKET_COLORS,
} from '../utils/workflowEngine';
import {
  applyColorGradeToImage,
  renderOfflineVideo,
  synthesizeOfflineImage,
} from '../utils/synthRenderer';
import { MediaThumb } from './MediaThumb';

interface WorkflowCanvasProps {
  workflows: WorkflowDocument[];
  activeWorkflowId: string;
  onSelectWorkflow: (id: string) => void;
  onUpdateWorkflow: (wf: WorkflowDocument) => void;
  onAssetCreated: (asset: MediaAsset) => void;
  onOpenInVideoStudio: (imageUrl: string) => void;
  galleryAssets: MediaAsset[];
  runTrigger: number;
}

const NODE_WIDTH = 252;
const SOCKET_START_Y = 59;
const SOCKET_ROW_H = 26;

interface PendingWire {
  sourceNodeId: string;
  sourceSocketId: string;
  socketType: SocketType;
}

export const WorkflowCanvas: React.FC<WorkflowCanvasProps> = ({
  workflows,
  activeWorkflowId,
  onSelectWorkflow,
  onUpdateWorkflow,
  onAssetCreated,
  onOpenInVideoStudio,
  galleryAssets,
  runTrigger,
}) => {
  const workflow = useMemo(
    () => workflows.find((w) => w.id === activeWorkflowId) ?? workflows[0],
    [workflows, activeWorkflowId]
  );

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(workflow?.nodes[0]?.id ?? null);
  const [zoom, setZoom] = useState(0.84);
  const [pan, setPan] = useState({ x: 20, y: 24 });
  const [pendingWire, setPendingWire] = useState<PendingWire | null>(null);
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [runMessage, setRunMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const dragRef = useRef<{
    type: 'node' | 'pan';
    nodeId?: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const importInputRef = useRef<HTMLInputElement>(null);
  const imageUploadRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const lastRunTriggerRef = useRef(runTrigger);

  const selectedNode = useMemo(
    () => workflow?.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [workflow, selectedNodeId]
  );

  useEffect(() => {
    if (!workflow) return;
    if (!selectedNodeId || !workflow.nodes.some((n) => n.id === selectedNodeId)) {
      setSelectedNodeId(workflow.nodes[workflow.nodes.length - 1]?.id ?? null);
    }
  }, [workflow, selectedNodeId]);

  const updateNodes = useCallback(
    (updater: (nodes: WorkflowNode[]) => WorkflowNode[]) => {
      onUpdateWorkflow({
        ...workflow,
        updatedAt: new Date().toISOString(),
        nodes: updater(workflow.nodes),
      });
    },
    [workflow, onUpdateWorkflow]
  );

  const updateNodeParam = useCallback(
    (nodeId: string, key: string, value: string | number | boolean) => {
      updateNodes((nodes) =>
        nodes.map((n) =>
          n.id === nodeId ? { ...n, params: { ...n.params, [key]: value }, status: 'idle' } : n
        )
      );
    },
    [updateNodes]
  );

  const executeWorkflow = useCallback(async () => {
    if (isRunning || !workflow) return;
    setErrorMessage(null);
    setPendingWire(null);
    const { order, hasCycle } = getTopologicalOrder(workflow.nodes, workflow.edges);
    if (hasCycle) {
      setErrorMessage('Workflow contains a circular connection. Disconnect a wire before running.');
      return;
    }

    setIsRunning(true);
    setRunMessage('Executing node graph...');

    const nodeMap = new Map<string, WorkflowNode>(
      workflow.nodes.map((n) => [n.id, { ...n, status: 'idle', errorMessage: undefined }])
    );

    const results = new Map<
      string,
      {
        prompt?: string;
        negativePrompt?: string;
        modelName?: string;
        style?: ImageStyle;
        steps?: number;
        seed?: number;
        imageUrl?: string;
        grade?: ColorGrade;
        grain?: number;
        contrast?: number;
        motion?: CameraMotion;
        atmosphere?: AtmosphereEffect;
        durationSec?: number;
        fps?: 24 | 30;
        intensity?: number;
        videoUrl?: string;
        posterUrl?: string;
        videoBlob?: Blob;
        aspectRatio?: AspectRatio;
        width?: number;
        height?: number;
      }
    >();

    const commitState = () => {
      onUpdateWorkflow({
        ...workflow,
        updatedAt: new Date().toISOString(),
        nodes: Array.from(nodeMap.values()),
      });
    };

    try {
      for (const nodeId of order) {
        const node = nodeMap.get(nodeId);
        if (!node) continue;

        node.status = 'running';
        setRunMessage(`Running ${node.title}...`);
        commitState();

        const incomingEdges = workflow.edges.filter((e) => e.targetNodeId === nodeId);
        const getInput = (socketId: string) => {
          const edge = incomingEdges.find((e) => e.targetSocketId === socketId);
          return edge ? results.get(edge.sourceNodeId) : undefined;
        };

        if (node.kind === 'prompt') {
          results.set(nodeId, {
            prompt: String(node.params.prompt || 'Quiet atmospheric horizon at dusk'),
            negativePrompt: String(node.params.negativePrompt || ''),
          });
        } else if (node.kind === 'checkpoint') {
          results.set(nodeId, {
            modelName: String(node.params.modelName || 'KalaSynth Editorial XL'),
            style: (String(node.params.style || 'editorial') as ImageStyle),
            steps: Number(node.params.steps) || 24,
            seed: Number(node.params.seed) || 48291,
          });
        } else if (node.kind === 'image_source') {
          const url = String(node.params.imageUrl || '/src/assets/images/sample_alpine_lake_1798347131071.jpg');
          node.outputAssetUrl = url;
          node.outputAssetType = 'image';
          results.set(nodeId, { imageUrl: url });
        } else if (node.kind === 'motion_ctrl') {
          results.set(nodeId, {
            motion: (String(node.params.motion || 'zoom_in') as CameraMotion),
            atmosphere: (String(node.params.atmosphere || 'mist') as AtmosphereEffect),
            durationSec: Number(node.params.durationSec) || 4,
            fps: (Number(node.params.fps) === 24 ? 24 : 30),
            intensity: Number(node.params.intensity) || 0.65,
          });
        } else if (node.kind === 'image_synth') {
          const p = getInput('in_prompt');
          const m = getInput('in_model');
          const imgIn = getInput('in_image');
          const aspectRatio = (String(node.params.aspectRatio || '16:9') as AspectRatio);
          const resolution = (Number(node.params.resolution) || 1024) as 768 | 1024 | 1536 | 2048;
          const seed = m?.seed ?? Math.floor(Math.random() * 999999);
          const prompt = p?.prompt || 'Minimalist alpine horizon at twilight';
          const rendered = await synthesizeOfflineImage({
            prompt,
            negativePrompt: p?.negativePrompt,
            style: m?.style ?? 'atmospheric',
            grade: 'neutral',
            aspectRatio,
            seed,
            steps: m?.steps ?? 24,
            resolution,
            grain: Number(node.params.grain ?? 0.2),
            contrast: Number(node.params.contrast ?? 1.06),
            sourceImageUrl: imgIn?.imageUrl,
            img2imgStrength: Number(node.params.img2imgStrength ?? 0.5),
          });
          node.outputAssetUrl = rendered.dataUrl;
          node.outputAssetType = 'image';
          results.set(nodeId, {
            prompt,
            modelName: m?.modelName ?? 'KalaSynth Offline',
            style: m?.style ?? 'atmospheric',
            seed,
            imageUrl: rendered.dataUrl,
            aspectRatio,
            width: rendered.width,
            height: rendered.height,
          });
        } else if (node.kind === 'color_grade') {
          const imgIn = getInput('in_image');
          const grade = (String(node.params.grade || 'amber_film') as ColorGrade);
          const contrast = Number(node.params.contrast ?? 1.08);
          const grain = Number(node.params.grain ?? 0.22);
          if (imgIn?.imageUrl) {
            const gradedUrl = await applyColorGradeToImage(
              imgIn.imageUrl,
              grade,
              contrast,
              grain,
              imgIn.seed ?? 202
            );
            node.outputAssetUrl = gradedUrl;
            node.outputAssetType = 'image';
            results.set(nodeId, {
              ...imgIn,
              imageUrl: gradedUrl,
              grade,
              contrast,
              grain,
            });
          } else {
            results.set(nodeId, { grade, contrast, grain });
          }
        } else if (node.kind === 'video_render') {
          const p = getInput('in_prompt');
          const imgIn = getInput('in_image');
          const motionIn = getInput('in_motion');
          const gradeIn = getInput('in_grade');
          const aspectRatio = (String(node.params.aspectRatio || '16:9') as AspectRatio);
          const resolution = (node.params.resolution === '1080p' ? '1080p' : '720p') as '720p' | '1080p';
          const mode = imgIn?.imageUrl ? 'image-to-video' : 'text-to-video';
          const prompt = p?.prompt || imgIn?.prompt || 'Cinematic twilight landscape drift';
          const durationSec = motionIn?.durationSec ?? 4;

          const vid = await renderOfflineVideo(
            {
              mode,
              prompt,
              sourceImageUrl: imgIn?.imageUrl,
              motion: motionIn?.motion ?? 'zoom_in',
              atmosphere: motionIn?.atmosphere ?? 'mist',
              grade: gradeIn?.grade ?? 'amber_film',
              style: imgIn?.style ?? 'atmospheric',
              aspectRatio,
              durationSec,
              fps: motionIn?.fps ?? 30,
              resolution,
              seed: imgIn?.seed ?? 51024,
              intensity: motionIn?.intensity ?? 0.65,
              grain: gradeIn?.grain ?? 0.18,
            },
            (pct) => setRunMessage(`Encoding WebM video · ${pct}%`)
          );

          node.outputAssetUrl = vid.dataUrl;
          node.outputAssetType = 'video';
          results.set(nodeId, {
            prompt,
            videoUrl: vid.dataUrl,
            posterUrl: vid.posterUrl,
            videoBlob: vid.blob,
            durationSec: vid.durationSec,
            aspectRatio,
            width: vid.width,
            height: vid.height,
            seed: imgIn?.seed ?? 51024,
            motion: motionIn?.motion ?? 'zoom_in',
            grade: gradeIn?.grade ?? 'amber_film',
            modelName: 'KalaMotion Cinema Engine',
          });
        } else if (node.kind === 'output_preview') {
          const vidIn = getInput('in_video');
          const imgIn = getInput('in_image');
          const saveEnabled = node.params.saveToGallery !== false;
          const prefix = String(node.params.filenamePrefix || 'workflow_output');

          if (vidIn?.videoUrl) {
            node.outputAssetUrl = vidIn.videoUrl;
            node.outputAssetType = 'video';
            if (saveEnabled) {
              onAssetCreated({
                id: `wf_vid_${Date.now()}`,
                title: `${prefix} (Video)`,
                type: 'video',
                prompt: vidIn.prompt || workflow.name,
                createdAt: new Date().toISOString(),
                aspectRatio: vidIn.aspectRatio ?? '16:9',
                width: vidIn.width ?? 1280,
                height: vidIn.height ?? 720,
                durationSec: vidIn.durationSec ?? 4,
                seed: vidIn.seed ?? 51024,
                modelName: vidIn.modelName ?? 'KalaMotion Cinema Engine',
                motion: vidIn.motion,
                grade: vidIn.grade,
                dataUrl: vidIn.videoUrl,
                blob: vidIn.videoBlob,
                posterUrl: vidIn.posterUrl,
                source: 'workflow',
              });
            }
          } else if (imgIn?.imageUrl) {
            node.outputAssetUrl = imgIn.imageUrl;
            node.outputAssetType = 'image';
            if (saveEnabled) {
              onAssetCreated({
                id: `wf_img_${Date.now()}`,
                title: prefix,
                type: 'image',
                prompt: imgIn.prompt || workflow.name,
                createdAt: new Date().toISOString(),
                aspectRatio: imgIn.aspectRatio ?? '16:9',
                width: imgIn.width ?? 1024,
                height: imgIn.height ?? 576,
                seed: imgIn.seed ?? 48291,
                modelName: imgIn.modelName ?? 'KalaSynth Editorial XL',
                style: imgIn.style,
                grade: imgIn.grade,
                dataUrl: imgIn.imageUrl,
                source: 'workflow',
              });
            }
          }
        }

        node.status = 'done';
        commitState();
      }
      setRunMessage('Workflow finished · Saved to Gallery');
      setSelectedNodeId(
        workflow.nodes.find((n) => n.kind === 'output_preview')?.id ?? selectedNodeId
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Workflow execution failed.';
      setErrorMessage(msg);
      setRunMessage(null);
    } finally {
      setIsRunning(false);
    }
  }, [isRunning, workflow, onUpdateWorkflow, onAssetCreated, selectedNodeId]);

  useEffect(() => {
    if (runTrigger !== lastRunTriggerRef.current) {
      lastRunTriggerRef.current = runTrigger;
      executeWorkflow();
    }
  }, [runTrigger, executeWorkflow]);

  const handlePointerDownCanvas = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-node-card]')) return;
    if ((e.target as HTMLElement).closest('button')) return;
    setPendingWire(null);
    dragRef.current = {
      type: 'pan',
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handlePointerDownNode = (e: React.PointerEvent, node: WorkflowNode) => {
    if ((e.target as HTMLElement).closest('button, input, select, textarea')) return;
    e.stopPropagation();
    setSelectedNodeId(node.id);
    dragRef.current = {
      type: 'node',
      nodeId: node.id,
      startX: e.clientX,
      startY: e.clientY,
      origX: node.x,
      origY: node.y,
    };
    canvasRef.current?.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (drag.type === 'pan') {
      setPan({ x: drag.origX + dx, y: drag.origY + dy });
    } else if (drag.type === 'node' && drag.nodeId) {
      const nextX = Math.max(12, Math.round(drag.origX + dx / zoom));
      const nextY = Math.max(12, Math.round(drag.origY + dy / zoom));
      updateNodes((nodes) =>
        nodes.map((n) => (n.id === drag.nodeId ? { ...n, x: nextX, y: nextY } : n))
      );
    }
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  const handleAddNode = (kind: NodeKind) => {
    const def = NODE_DEFINITIONS[kind];
    const id = `${kind}_${Date.now().toString(36)}`;
    const newNode: WorkflowNode = {
      id,
      kind,
      title: def.title,
      x: Math.round((-pan.x + 280) / zoom),
      y: Math.round((-pan.y + 180) / zoom),
      params: { ...def.defaultParams },
      status: 'idle',
    };
    onUpdateWorkflow({
      ...workflow,
      updatedAt: new Date().toISOString(),
      nodes: [...workflow.nodes, newNode],
    });
    setSelectedNodeId(id);
    setShowAddMenu(false);
  };

  const handleDeleteNode = (nodeId: string) => {
    onUpdateWorkflow({
      ...workflow,
      updatedAt: new Date().toISOString(),
      nodes: workflow.nodes.filter((n) => n.id !== nodeId),
      edges: workflow.edges.filter((e) => e.sourceNodeId !== nodeId && e.targetNodeId !== nodeId),
    });
    if (selectedNodeId === nodeId) setSelectedNodeId(null);
  };

  const handleOutputClick = (node: WorkflowNode, socketId: string, socketType: SocketType) => {
    setErrorMessage(null);
    if (
      pendingWire &&
      pendingWire.sourceNodeId === node.id &&
      pendingWire.sourceSocketId === socketId
    ) {
      setPendingWire(null);
      return;
    }
    setPendingWire({ sourceNodeId: node.id, sourceSocketId: socketId, socketType });
  };

  const handleInputClick = (node: WorkflowNode, socketId: string, socketType: SocketType) => {
    if (!pendingWire) return;
    setErrorMessage(null);
    if (!canConnectSockets(pendingWire.socketType, socketType)) {
      setErrorMessage(`Cannot connect ${pendingWire.socketType} output to ${socketType} input.`);
      return;
    }
    if (createsCycle(workflow.edges, workflow.nodes, pendingWire.sourceNodeId, node.id)) {
      setErrorMessage('That connection would create a loop in the workflow.');
      return;
    }
    const filtered = workflow.edges.filter(
      (e) => !(e.targetNodeId === node.id && e.targetSocketId === socketId)
    );
    const edge: WorkflowEdge = {
      id: `edge_${Date.now().toString(36)}`,
      sourceNodeId: pendingWire.sourceNodeId,
      sourceSocketId: pendingWire.sourceSocketId,
      targetNodeId: node.id,
      targetSocketId: socketId,
      socketType,
    };
    onUpdateWorkflow({
      ...workflow,
      updatedAt: new Date().toISOString(),
      edges: [...filtered, edge],
    });
    setPendingWire(null);
  };

  const handleRemoveEdge = (edgeId: string) => {
    onUpdateWorkflow({
      ...workflow,
      updatedAt: new Date().toISOString(),
      edges: workflow.edges.filter((e) => e.id !== edgeId),
    });
  };

  const handleExportJson = () => {
    const json = exportWorkflowToJson(workflow);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${workflow.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const imported = importWorkflowFromJson(text);
      onUpdateWorkflow(imported);
      setRunMessage(`Imported "${imported.name}"`);
      setErrorMessage(null);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to parse workflow JSON.');
    } finally {
      e.target.value = '';
    }
  };

  const handleImageFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedNode) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        updateNodes((nodes) =>
          nodes.map((n) =>
            n.id === selectedNode.id
              ? {
                  ...n,
                  outputAssetUrl: reader.result as string,
                  outputAssetType: 'image',
                  params: { ...n.params, imageUrl: reader.result as string, label: file.name },
                }
              : n
          )
        );
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const getSocketPosition = (node: WorkflowNode, socketId: string, side: 'in' | 'out') => {
    const def = NODE_DEFINITIONS[node.kind];
    const list = side === 'in' ? def.inputs : def.outputs;
    const idx = Math.max(0, list.findIndex((s) => s.id === socketId));
    return {
      x: side === 'in' ? node.x : node.x + NODE_WIDTH,
      y: node.y + SOCKET_START_Y + idx * SOCKET_ROW_H,
    };
  };

  return (
    <div className="flex flex-col lg:flex-row h-[calc(100vh-64px)] min-h-[640px] w-full overflow-hidden">
      {/* Main Node Graph Viewport */}
      <div className="flex flex-1 flex-col min-w-0">
        {/* Workspace Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2A303B] bg-[#16191F] px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <label htmlFor="workflow-preset-select" className="sr-only">
              Workflow preset
            </label>
            <select
              id="workflow-preset-select"
              value={workflow.id}
              onChange={(e) => onSelectWorkflow(e.target.value)}
              className="rounded-md border border-[#2A303B] bg-[#0F1115] px-3 py-1.5 text-sm font-medium text-[#F2F4F7] focus:border-[#E59A2B] cursor-pointer"
            >
              {workflows.map((wf) => (
                <option key={wf.id} value={wf.id}>
                  {wf.name}
                </option>
              ))}
            </select>

            <div className="relative">
              <button
                type="button"
                onClick={() => setShowAddMenu((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#2A303B] bg-[#1D2129] px-3 py-1.5 text-xs font-medium text-[#F2F4F7] hover:border-[#39414F] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add Node
              </button>
              {showAddMenu && (
                <div className="absolute left-0 top-full z-30 mt-1.5 w-60 rounded-lg border border-[#2A303B] bg-[#16191F] p-1.5 shadow-xl">
                  {(Object.keys(NODE_DEFINITIONS) as NodeKind[]).map((kind) => {
                    const def = NODE_DEFINITIONS[kind];
                    return (
                      <button
                        key={kind}
                        type="button"
                        onClick={() => handleAddNode(kind)}
                        className="flex w-full flex-col items-start rounded-md px-3 py-2 text-left hover:bg-[#1D2129] cursor-pointer"
                      >
                        <span className="text-xs font-semibold text-[#F2F4F7]">{def.title}</span>
                        <span className="text-[11px] text-[#9CA6B4]">{def.category}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={handleExportJson}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#2A303B] bg-[#1D2129] px-3 py-1.5 text-xs font-medium text-[#9CA6B4] hover:text-[#F2F4F7] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              Export JSON
            </button>

            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#2A303B] bg-[#1D2129] px-3 py-1.5 text-xs font-medium text-[#9CA6B4] hover:text-[#F2F4F7] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
              Import
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept="application/json"
              className="hidden"
              onChange={handleImportJson}
            />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center rounded-md border border-[#2A303B] bg-[#0F1115]">
              <button
                type="button"
                aria-label="Zoom out canvas"
                onClick={() => setZoom((z) => Math.max(0.55, Number((z - 0.1).toFixed(2))))}
                className="px-2 py-1.5 text-[#9CA6B4] hover:text-[#F2F4F7] cursor-pointer"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <span className="px-2 text-xs font-mono tabular-nums text-[#9CA6B4]">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                aria-label="Zoom in canvas"
                onClick={() => setZoom((z) => Math.min(1.4, Number((z + 0.1).toFixed(2))))}
                className="px-2 py-1.5 text-[#9CA6B4] hover:text-[#F2F4F7] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label="Reset canvas view"
                onClick={() => {
                  setZoom(0.84);
                  setPan({ x: 20, y: 24 });
                }}
                className="border-l border-[#2A303B] px-2 py-1.5 text-[#9CA6B4] hover:text-[#F2F4F7] cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            </div>
            {isRunning && (
              <span className="text-xs font-mono text-[#E59A2B]">Running...</span>
            )}
          </div>
        </div>

        {/* Contextual feedback strip (only shown when active) */}
        {(errorMessage || runMessage || pendingWire) && (
          <div className="flex items-center justify-between border-b border-[#2A303B] bg-[#111316] px-4 py-2 text-xs">
            <span
              className={
                errorMessage
                  ? 'text-[#F07D7D]'
                  : pendingWire
                  ? 'text-[#E59A2B]'
                  : 'text-[#9CA6B4]'
              }
            >
              {errorMessage
                ? errorMessage
                : pendingWire
                ? `Select a matching ${pendingWire.socketType} input socket to complete the wire`
                : runMessage}
            </span>
            <button
              type="button"
              aria-label="Dismiss message"
              onClick={() => {
                setErrorMessage(null);
                setRunMessage(null);
                setPendingWire(null);
              }}
              className="text-[#788291] hover:text-[#F2F4F7] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Interactive Node Graph Canvas */}
        <div
          ref={canvasRef}
          data-testid="workflow-canvas"
          onPointerDown={handlePointerDownCanvas}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className="studio-grid relative flex-1 overflow-auto touch-none select-none cursor-grab active:cursor-grabbing"
        >
          <div
            className="relative h-[860px] w-[1420px] origin-top-left"
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            }}
          >
            {/* SVG Bezier Wires */}
            <svg
              className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
              aria-hidden="true"
            >
              {workflow.edges.map((edge) => {
                const src = workflow.nodes.find((n) => n.id === edge.sourceNodeId);
                const tgt = workflow.nodes.find((n) => n.id === edge.targetNodeId);
                if (!src || !tgt) return null;
                const p1 = getSocketPosition(src, edge.sourceSocketId, 'out');
                const p2 = getSocketPosition(tgt, edge.targetSocketId, 'in');
                const dx = Math.max(60, Math.abs(p2.x - p1.x) * 0.5);
                const d = `M ${p1.x} ${p1.y} C ${p1.x + dx} ${p1.y}, ${p2.x - dx} ${p2.y}, ${p2.x} ${p2.y}`;
                const color = SOCKET_COLORS[edge.socketType];
                const midX = (p1.x + p2.x) / 2;
                const midY = (p1.y + p2.y) / 2;
                return (
                  <g key={edge.id}>
                    <path d={d} stroke={color} strokeOpacity="0.22" strokeWidth="6" fill="none" />
                    <path d={d} stroke={color} strokeWidth="2.2" fill="none" />
                    <g
                      className="pointer-events-auto cursor-pointer opacity-70 hover:opacity-100"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        handleRemoveEdge(edge.id);
                      }}
                    >
                      <circle cx={midX} cy={midY} r="9" fill="#16191F" stroke="#39414F" strokeWidth="1" />
                      <text
                        x={midX}
                        y={midY + 3.5}
                        textAnchor="middle"
                        fill="#9CA6B4"
                        fontSize="11"
                        fontFamily="sans-serif"
                      >
                        ×
                      </text>
                    </g>
                  </g>
                );
              })}
            </svg>

            {/* Draggable Nodes */}
            {workflow.nodes.map((node) => {
              const def = NODE_DEFINITIONS[node.kind];
              const isSelected = selectedNodeId === node.id;
              const rows = Math.max(def.inputs.length, def.outputs.length, 1);
              return (
                <div
                  key={node.id}
                  data-node-card="true"
                  onPointerDown={(e) => handlePointerDownNode(e, node)}
                  style={{ left: node.x, top: node.y, width: NODE_WIDTH }}
                  className={`absolute rounded-lg border bg-[#16191F] transition-colors ${
                    isSelected
                      ? 'border-[#E59A2B] ring-1 ring-[#E59A2B]/40'
                      : node.status === 'running'
                      ? 'border-[#8CB4FF]'
                      : 'border-[#2A303B] hover:border-[#39414F]'
                  }`}
                >
                  {/* Node Header */}
                  <div className="flex items-center justify-between gap-2 border-b border-[#2A303B] px-3 py-2.5">
                    <button
                      type="button"
                      onClick={() => setSelectedNodeId(node.id)}
                      className="text-left text-xs font-semibold text-[#F2F4F7] truncate cursor-pointer"
                    >
                      {node.title}
                    </button>
                    <span className="text-[11px] font-mono text-[#9CA6B4] shrink-0">
                      {node.status === 'running'
                        ? 'Running'
                        : node.status === 'done'
                        ? 'Ready'
                        : def.category}
                    </span>
                  </div>

                  {/* Sockets area */}
                  <div
                    className="relative px-3 pt-3 pb-2"
                    style={{ minHeight: rows * SOCKET_ROW_H + 18 }}
                  >
                    <div className="flex justify-between gap-3">
                      <div className="flex flex-col gap-2">
                        {def.inputs.map((inp) => (
                          <div key={inp.id} className="relative flex h-[18px] items-center">
                            <button
                              type="button"
                              aria-label={`Connect ${inp.type} input ${inp.label} on ${node.title}`}
                              onClick={(ev) => {
                                ev.stopPropagation();
                                handleInputClick(node, inp.id, inp.type);
                              }}
                              style={{ borderColor: SOCKET_COLORS[inp.type] }}
                              className={`-ml-[18px] mr-2 h-3 w-3 rounded-full border-2 bg-[#0F1115] transition-transform hover:scale-125 cursor-pointer ${
                                pendingWire && pendingWire.socketType === inp.type
                                  ? 'scale-125 ring-2 ring-[#E59A2B]/50'
                                  : ''
                              }`}
                            />
                            <span className="text-[11px] text-[#9CA6B4] whitespace-nowrap">
                              {inp.label}
                            </span>
                          </div>
                        ))}
                      </div>
                      <div className="flex flex-col items-end gap-2">
                        {def.outputs.map((out) => (
                          <div key={out.id} className="relative flex h-[18px] items-center">
                            <span className="text-[11px] text-[#9CA6B4] whitespace-nowrap">
                              {out.label}
                            </span>
                            <button
                              type="button"
                              aria-label={`Start ${out.type} wire from ${out.label} on ${node.title}`}
                              onClick={(ev) => {
                                ev.stopPropagation();
                                handleOutputClick(node, out.id, out.type);
                              }}
                              style={{
                                borderColor: SOCKET_COLORS[out.type],
                                backgroundColor:
                                  pendingWire?.sourceNodeId === node.id &&
                                  pendingWire?.sourceSocketId === out.id
                                    ? SOCKET_COLORS[out.type]
                                    : '#0F1115',
                              }}
                              className="-mr-[18px] ml-2 h-3 w-3 rounded-full border-2 transition-transform hover:scale-125 cursor-pointer"
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Compact Node Summary or Live Preview */}
                  <div className="border-t border-[#2A303B]/80 px-3 py-2.5 text-[11px] text-[#9CA6B4]">
                    {node.kind === 'prompt' && (
                      <p className="line-clamp-3 leading-relaxed text-[#D8DEE7]">
                        {String(node.params.prompt || '')}
                      </p>
                    )}

                    {node.kind === 'checkpoint' && (
                      <div className="space-y-1">
                        <div className="font-medium text-[#F2F4F7] truncate">
                          {String(node.params.modelName)}
                        </div>
                        <div className="font-mono tabular-nums text-[#788291]">
                          {String(node.params.style)} · {String(node.params.steps)} steps · seed {String(node.params.seed)}
                        </div>
                      </div>
                    )}

                    {node.kind === 'motion_ctrl' && (
                      <div className="font-mono tabular-nums text-[#D8DEE7]">
                        {String(node.params.motion).replace('_', ' ')} · {String(node.params.durationSec)}s · {String(node.params.fps)} fps · {String(node.params.atmosphere)}
                      </div>
                    )}

                    {(node.kind === 'image_source' ||
                      node.kind === 'image_synth' ||
                      node.kind === 'color_grade' ||
                      node.kind === 'video_render' ||
                      node.kind === 'output_preview') && (
                      <div className="space-y-2">
                        {node.outputAssetUrl ? (
                          node.outputAssetType === 'video' ? (
                            <video
                              src={node.outputAssetUrl}
                              controls
                              muted
                              loop
                              playsInline
                              className="aspect-video w-full rounded border border-[#2A303B] bg-[#0F1115] object-cover"
                            />
                          ) : (
                            <MediaThumb
                              src={node.outputAssetUrl}
                              alt={node.title}
                              type="image"
                              className="aspect-video w-full rounded border border-[#2A303B]"
                            />
                          )
                        ) : (
                          <div className="flex aspect-video w-full items-center justify-center rounded bg-[#0F1115] text-[11px] text-[#788291]">
                            Run graph to render output
                          </div>
                        )}
                        <div className="flex items-center justify-between font-mono tabular-nums text-[11px] text-[#788291]">
                          <span>
                            {node.kind === 'color_grade'
                              ? String(node.params.grade).replace('_', ' ')
                              : node.kind === 'video_render'
                              ? `${String(node.params.aspectRatio)} · ${String(node.params.resolution)}`
                              : node.kind === 'image_synth'
                              ? `${String(node.params.aspectRatio)} · ${String(node.params.resolution)}px`
                              : node.kind === 'output_preview'
                              ? node.outputAssetType === 'video'
                                ? 'WebM Ready'
                                : 'PNG / Local'
                              : String(node.params.label || 'Source frame')}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Right Inspector Sidebar */}
      <aside className="w-full lg:w-[320px] shrink-0 border-t lg:border-t-0 lg:border-l border-[#2A303B] bg-[#16191F] overflow-y-auto p-5">
        <div className="flex items-center justify-between gap-2 pb-4 border-b border-[#2A303B]">
          <div>
            <h2 className="text-sm font-semibold text-[#F2F4F7]">
              {selectedNode ? selectedNode.title : 'Workflow Inspector'}
            </h2>
            <p className="mt-0.5 text-xs text-[#9CA6B4]">
              {selectedNode
                ? NODE_DEFINITIONS[selectedNode.kind].description
                : workflow.description}
            </p>
          </div>
          {selectedNode && workflow.nodes.length > 1 && (
            <button
              type="button"
              aria-label={`Delete ${selectedNode.title}`}
              onClick={() => handleDeleteNode(selectedNode.id)}
              className="rounded-md p-2 text-[#9CA6B4] hover:bg-[#1D2129] hover:text-[#F07D7D] cursor-pointer shrink-0"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>

        {selectedNode ? (
          <div className="mt-5 space-y-4">
            {selectedNode.kind === 'prompt' && (
              <>
                <div>
                  <label htmlFor="node-prompt" className="block text-xs font-medium text-[#9CA6B4]">
                    Positive Prompt
                  </label>
                  <textarea
                    id="node-prompt"
                    rows={4}
                    value={String(selectedNode.params.prompt || '')}
                    onChange={(e) => updateNodeParam(selectedNode.id, 'prompt', e.target.value)}
                    className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] p-2.5 text-sm text-[#F2F4F7] focus:border-[#E59A2B]"
                  />
                </div>
                <div>
                  <label htmlFor="node-neg-prompt" className="block text-xs font-medium text-[#9CA6B4]">
                    Negative Prompt
                  </label>
                  <input
                    id="node-neg-prompt"
                    type="text"
                    value={String(selectedNode.params.negativePrompt || '')}
                    onChange={(e) =>
                      updateNodeParam(selectedNode.id, 'negativePrompt', e.target.value)
                    }
                    className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-2.5 py-2 text-sm text-[#F2F4F7] focus:border-[#E59A2B]"
                  />
                </div>
              </>
            )}

            {selectedNode.kind === 'checkpoint' && (
              <>
                <div>
                  <label htmlFor="node-model" className="block text-xs font-medium text-[#9CA6B4]">
                    Offline Profile / Model
                  </label>
                  <select
                    id="node-model"
                    value={String(selectedNode.params.modelName)}
                    onChange={(e) => updateNodeParam(selectedNode.id, 'modelName', e.target.value)}
                    className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-2.5 py-2 text-sm text-[#F2F4F7]"
                  >
                    <option value="KalaSynth Atmospheric XL">KalaSynth Atmospheric XL</option>
                    <option value="KalaSynth Editorial 35mm">KalaSynth Editorial 35mm</option>
                    <option value="KalaSynth Architectural">KalaSynth Architectural</option>
                    <option value="KalaSynth Minimal Studio">KalaSynth Minimal Studio</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="node-style" className="block text-xs font-medium text-[#9CA6B4]">
                    Visual Style
                  </label>
                  <select
                    id="node-style"
                    value={String(selectedNode.params.style)}
                    onChange={(e) => updateNodeParam(selectedNode.id, 'style', e.target.value)}
                    className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-2.5 py-2 text-sm text-[#F2F4F7]"
                  >
                    <option value="atmospheric">Atmospheric Landscape</option>
                    <option value="editorial">Editorial Documentary</option>
                    <option value="architectural">Architectural Concrete</option>
                    <option value="botanical">Botanical Still Life</option>
                    <option value="minimal">Minimal Gallery</option>
                    <option value="noir">Silver Noir</option>
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="node-steps" className="block text-xs font-medium text-[#9CA6B4]">
                      Detail Steps
                    </label>
                    <input
                      id="node-steps"
                      type="number"
                      min={8}
                      max={40}
                      value={Number(selectedNode.params.steps) || 24}
                      onChange={(e) => updateNodeParam(selectedNode.id, 'steps', Number(e.target.value))}
                      className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-2.5 py-2 font-mono tabular-nums text-sm text-[#F2F4F7]"
                    />
                  </div>
                  <div>
                    <label htmlFor="node-seed" className="block text-xs font-medium text-[#9CA6B4]">
                      Seed
                    </label>
                    <input
                      id="node-seed"
                      type="number"
                      value={Number(selectedNode.params.seed) || 48291}
                      onChange={(e) => updateNodeParam(selectedNode.id, 'seed', Number(e.target.value))}
                      className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-2.5 py-2 font-mono tabular-nums text-sm text-[#F2F4F7]"
                    />
                  </div>
                </div>
              </>
            )}

            {selectedNode.kind === 'image_source' && (
              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => imageUploadRef.current?.click()}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-[#39414F] bg-[#1D2129] px-4 py-2 text-xs font-medium text-[#F2F4F7] hover:border-[#E59A2B] cursor-pointer"
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  Upload Local Image
                </button>
                <input
                  ref={imageUploadRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handleImageFileUpload}
                />
                <div className="grid grid-cols-2 gap-2">
                  {galleryAssets
                    .filter((a) => a.type === 'image')
                    .slice(0, 4)
                    .map((asset) => (
                      <button
                        key={asset.id}
                        type="button"
                        onClick={() =>
                          updateNodes((nodes) =>
                            nodes.map((n) =>
                              n.id === selectedNode.id
                                ? {
                                    ...n,
                                    outputAssetUrl: asset.dataUrl,
                                    outputAssetType: 'image',
                                    params: { ...n.params, imageUrl: asset.dataUrl, label: asset.title },
                                  }
                                : n
                            )
                          )
                        }
                        className="overflow-hidden rounded border border-[#2A303B] hover:border-[#E59A2B] cursor-pointer"
                      >
                        <MediaThumb
                          src={asset.dataUrl}
                          alt={asset.title}
                          type="image"
                          className="aspect-video w-full"
                        />
                      </button>
                    ))}
                </div>
              </div>
            )}

            {selectedNode.kind === 'image_synth' && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="node-aspect" className="block text-xs font-medium text-[#9CA6B4]">
                      Aspect Ratio
                    </label>
                    <select
                      id="node-aspect"
                      value={String(selectedNode.params.aspectRatio)}
                      onChange={(e) =>
                        updateNodeParam(selectedNode.id, 'aspectRatio', e.target.value)
                      }
                      className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-2.5 py-2 text-sm text-[#F2F4F7]"
                    >
                      <option value="16:9">16:9</option>
                      <option value="1:1">1:1</option>
                      <option value="9:16">9:16</option>
                      <option value="4:3">4:3</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="node-res" className="block text-xs font-medium text-[#9CA6B4]">
                      Resolution
                    </label>
                    <select
                      id="node-res"
                      value={String(selectedNode.params.resolution)}
                      onChange={(e) =>
                        updateNodeParam(selectedNode.id, 'resolution', Number(e.target.value))
                      }
                      className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-2.5 py-2 font-mono text-sm text-[#F2F4F7]"
                    >
                      <option value="768">768px</option>
                      <option value="1024">1024px</option>
                      <option value="1536">1536px</option>
                      <option value="2048">2048px</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label htmlFor="node-contrast" className="flex justify-between text-xs font-medium text-[#9CA6B4]">
                    <span>Contrast</span>
                    <span className="font-mono tabular-nums">{Number(selectedNode.params.contrast ?? 1.08).toFixed(2)}</span>
                  </label>
                  <input
                    id="node-contrast"
                    type="range"
                    min="0.8"
                    max="1.4"
                    step="0.02"
                    value={Number(selectedNode.params.contrast ?? 1.08)}
                    onChange={(e) =>
                      updateNodeParam(selectedNode.id, 'contrast', Number(e.target.value))
                    }
                    className="mt-2 w-full accent-[#E59A2B]"
                  />
                </div>
              </>
            )}

            {selectedNode.kind === 'color_grade' && (
              <>
                <div>
                  <label htmlFor="node-grade" className="block text-xs font-medium text-[#9CA6B4]">
                    Film LUT Profile
                  </label>
                  <select
                    id="node-grade"
                    value={String(selectedNode.params.grade)}
                    onChange={(e) => updateNodeParam(selectedNode.id, 'grade', e.target.value)}
                    className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-2.5 py-2 text-sm text-[#F2F4F7]"
                  >
                    <option value="amber_film">Amber Film (Portra)</option>
                    <option value="golden_hour">Golden Hour</option>
                    <option value="cool_slate">Cool Twilight Slate</option>
                    <option value="velvia">Velvia Rich</option>
                    <option value="silver_noir">Silver Noir B&W</option>
                    <option value="neutral">Neutral Balance</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="node-grain" className="flex justify-between text-xs font-medium text-[#9CA6B4]">
                    <span>Analog Grain</span>
                    <span className="font-mono tabular-nums">{Math.round(Number(selectedNode.params.grain ?? 0.22) * 100)}%</span>
                  </label>
                  <input
                    id="node-grain"
                    type="range"
                    min="0"
                    max="0.7"
                    step="0.02"
                    value={Number(selectedNode.params.grain ?? 0.22)}
                    onChange={(e) => updateNodeParam(selectedNode.id, 'grain', Number(e.target.value))}
                    className="mt-2 w-full accent-[#E59A2B]"
                  />
                </div>
              </>
            )}

            {selectedNode.kind === 'motion_ctrl' && (
              <>
                <div>
                  <label htmlFor="node-motion" className="block text-xs font-medium text-[#9CA6B4]">
                    Camera Rig
                  </label>
                  <select
                    id="node-motion"
                    value={String(selectedNode.params.motion)}
                    onChange={(e) => updateNodeParam(selectedNode.id, 'motion', e.target.value)}
                    className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-2.5 py-2 text-sm text-[#F2F4F7]"
                  >
                    <option value="zoom_in">Slow Zoom In</option>
                    <option value="zoom_out">Slow Zoom Out</option>
                    <option value="pan_right">Horizontal Pan Right</option>
                    <option value="pan_left">Horizontal Pan Left</option>
                    <option value="tilt_up">Cinematic Tilt Up</option>
                    <option value="dolly_orbit">Subtle Dolly Orbit</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="node-atmo" className="block text-xs font-medium text-[#9CA6B4]">
                    Atmosphere Layer
                  </label>
                  <select
                    id="node-atmo"
                    value={String(selectedNode.params.atmosphere)}
                    onChange={(e) => updateNodeParam(selectedNode.id, 'atmosphere', e.target.value)}
                    className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-2.5 py-2 text-sm text-[#F2F4F7]"
                  >
                    <option value="mist">Drifting Mist</option>
                    <option value="rays">Sun Rays</option>
                    <option value="dust">Warm Dust Motes</option>
                    <option value="rain">Fine Rain</option>
                    <option value="snow">Soft Snowfall</option>
                    <option value="none">Clean Frame</option>
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="node-dur" className="block text-xs font-medium text-[#9CA6B4]">
                      Duration (s)
                    </label>
                    <input
                      id="node-dur"
                      type="number"
                      min={2}
                      max={8}
                      value={Number(selectedNode.params.durationSec) || 4}
                      onChange={(e) =>
                        updateNodeParam(selectedNode.id, 'durationSec', Number(e.target.value))
                      }
                      className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-2.5 py-2 font-mono tabular-nums text-sm text-[#F2F4F7]"
                    />
                  </div>
                  <div>
                    <label htmlFor="node-fps" className="block text-xs font-medium text-[#9CA6B4]">
                      FPS
                    </label>
                    <select
                      id="node-fps"
                      value={String(selectedNode.params.fps)}
                      onChange={(e) => updateNodeParam(selectedNode.id, 'fps', Number(e.target.value))}
                      className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-2.5 py-2 font-mono text-sm text-[#F2F4F7]"
                    >
                      <option value="24">24</option>
                      <option value="30">30</option>
                    </select>
                  </div>
                </div>
              </>
            )}

            {selectedNode.kind === 'video_render' && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="vid-aspect" className="block text-xs font-medium text-[#9CA6B4]">
                    Aspect Ratio
                  </label>
                  <select
                    id="vid-aspect"
                    value={String(selectedNode.params.aspectRatio)}
                    onChange={(e) =>
                      updateNodeParam(selectedNode.id, 'aspectRatio', e.target.value)
                    }
                    className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-2.5 py-2 text-sm text-[#F2F4F7]"
                  >
                    <option value="16:9">16:9</option>
                    <option value="9:16">9:16</option>
                    <option value="1:1">1:1</option>
                    <option value="4:3">4:3</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="vid-res" className="block text-xs font-medium text-[#9CA6B4]">
                    Resolution
                  </label>
                  <select
                    id="vid-res"
                    value={String(selectedNode.params.resolution)}
                    onChange={(e) =>
                      updateNodeParam(selectedNode.id, 'resolution', e.target.value)
                    }
                    className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-2.5 py-2 font-mono text-sm text-[#F2F4F7]"
                  >
                    <option value="720p">720p</option>
                    <option value="1080p">1080p</option>
                  </select>
                </div>
              </div>
            )}

            {selectedNode.kind === 'output_preview' && (
              <>
                <div>
                  <label htmlFor="out-prefix" className="block text-xs font-medium text-[#9CA6B4]">
                    File Prefix
                  </label>
                  <input
                    id="out-prefix"
                    type="text"
                    value={String(selectedNode.params.filenamePrefix || '')}
                    onChange={(e) =>
                      updateNodeParam(selectedNode.id, 'filenamePrefix', e.target.value)
                    }
                    className="mt-1.5 w-full rounded-md border border-[#2A303B] bg-[#0F1115] px-2.5 py-2 text-sm text-[#F2F4F7]"
                  />
                </div>
                {selectedNode.outputAssetUrl && (
                  <div className="space-y-2 pt-2">
                    <a
                      href={selectedNode.outputAssetUrl}
                      download={`${String(selectedNode.params.filenamePrefix || 'kalanode')}.${
                        selectedNode.outputAssetType === 'video' ? 'webm' : 'png'
                      }`}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-[#39414F] bg-[#1D2129] px-4 py-2 text-xs font-medium text-[#F2F4F7] hover:border-[#E59A2B]"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      Download {selectedNode.outputAssetType === 'video' ? 'WebM' : 'PNG'}
                    </a>
                    {selectedNode.outputAssetType === 'image' && (
                      <button
                        type="button"
                        onClick={() => onOpenInVideoStudio(selectedNode.outputAssetUrl!)}
                        className="inline-flex w-full items-center justify-center rounded-md bg-[#E59A2B] px-4 py-2 text-xs font-semibold text-[#121212] hover:bg-[#F0AB42] cursor-pointer"
                      >
                        Animate in Video Studio
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        ) : (
          <p className="mt-6 text-xs text-[#788291]">
            Select any node on the canvas to adjust its parameters, upload source media, or remove it.
          </p>
        )}

        {/* Socket Legend */}
        <div className="mt-8 border-t border-[#2A303B] pt-4">
          <div className="text-xs font-medium text-[#9CA6B4]">Port Types</div>
          <div className="mt-2.5 grid grid-cols-2 gap-y-2 text-[11px] text-[#9CA6B4]">
            {(Object.keys(SOCKET_COLORS) as SocketType[]).map((type) => (
              <div key={type} className="flex items-center gap-2">
                <span
                  className="inline-block h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: SOCKET_COLORS[type] }}
                  aria-hidden="true"
                />
                <span>{type.charAt(0) + type.slice(1).toLowerCase()}</span>
              </div>
            ))}
          </div>
        </div>
      </aside>
    </div>
  );
};
