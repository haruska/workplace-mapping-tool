import {
  BaseEdge,
  useInternalNode,
  useReactFlow,
  type EdgeProps,
  type InternalNode,
} from "@xyflow/react";
import { useRef, useState, type PointerEvent } from "react";
import {
  dashArray,
  edgePath,
  offsetFromHandle,
  type Point,
  type Rect,
} from "./geometry";
import type { FlowEdge, FlowNode } from "./toFlow";

export type CanvasEdge = FlowEdge & {
  data: NonNullable<FlowEdge["data"]> & {
    canEdit: boolean;
    onMidpoint: (id: string, dx: number | null, dy: number | null) => unknown;
  };
};

function measuredRect(node: InternalNode | undefined): Rect | null {
  if (!node?.measured.width || !node.measured.height) return null;
  const { width, height } = node.measured;
  return { ...node.internals.positionAbsolute, width, height };
}

export function MidpointEdge({
  id,
  source,
  target,
  selected,
  data,
  markerStart,
  markerEnd,
}: EdgeProps<CanvasEdge>) {
  const sourceNode = useInternalNode<FlowNode>(source);
  const targetNode = useInternalNode<FlowNode>(target);
  const sourceRect = measuredRect(sourceNode);
  const targetRect = measuredRect(targetNode);
  const { screenToFlowPosition } = useReactFlow();
  const [liveHandle, setLiveHandle] = useState<Point | null>(null);
  const drag = useRef<{ pointerId: number; start: Point; handle: Point } | null>(null);

  if (!sourceRect || !targetRect || !data) return null;

  const { edge, onMidpoint, canEdit } = data;
  const sourceCenter = {
    x: sourceRect.x + sourceRect.width / 2,
    y: sourceRect.y + sourceRect.height / 2,
  };
  const targetCenter = {
    x: targetRect.x + targetRect.width / 2,
    y: targetRect.y + targetRect.height / 2,
  };
  const offset = liveHandle
    ? offsetFromHandle(sourceCenter, targetCenter, liveHandle)
    : edge.dx === null || edge.dy === null
      ? null
      : { x: edge.dx, y: edge.dy };
  const { path, handle } = edgePath(
    sourceRect,
    targetRect,
    offset,
    sourceNode?.data.shape ?? "rectangle",
    targetNode?.data.shape ?? "rectangle",
  );

  function handleAt(event: PointerEvent<SVGCircleElement>): Point | null {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return null;
    const pointer = screenToFlowPosition({ x: event.clientX, y: event.clientY });
    return {
      x: active.handle.x + (pointer.x - active.start.x),
      y: active.handle.y + (pointer.y - active.start.y),
    };
  }

  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerStart={markerStart}
        markerEnd={markerEnd}
        style={{ strokeDasharray: dashArray(edge.style) }}
      />
      {selected && canEdit && (
        <circle
          cx={handle.x}
          cy={handle.y}
          r={7}
          className="midpoint-handle nodrag nopan"
          onPointerDown={(event) => {
            if (event.button !== 0 || drag.current) return;
            event.stopPropagation();
            drag.current = {
              pointerId: event.pointerId,
              start: screenToFlowPosition({ x: event.clientX, y: event.clientY }),
              handle,
            };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            const point = handleAt(event);
            if (point) setLiveHandle(point);
          }}
          onPointerUp={(event) => {
            const point = handleAt(event);
            if (!point || !drag.current) return;
            const start = drag.current.handle;
            drag.current = null;
            if (point.x === start.x && point.y === start.y) {
              setLiveHandle(null);
              return;
            }
            setLiveHandle(point);
            const { x, y } = offsetFromHandle(sourceCenter, targetCenter, point);
            void Promise.resolve(onMidpoint(id, x, y)).then(() => {
              if (!drag.current) {
                setLiveHandle((current) => (current === point ? null : current));
              }
            });
          }}
          onLostPointerCapture={(event) => {
            if (drag.current?.pointerId !== event.pointerId) return;
            drag.current = null;
            setLiveHandle(null);
          }}
          onDoubleClick={(event) => {
            event.stopPropagation();
            setLiveHandle(null);
            void onMidpoint(id, null, null);
          }}
        >
          <title>Drag to bend; double-click to straighten</title>
        </circle>
      )}
    </>
  );
}
