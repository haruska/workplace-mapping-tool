import { Handle, Position, type NodeProps } from "@xyflow/react";
import { textColor } from "./appearance";
import type { FlowNode } from "./toFlow";

export function NodeView({ data, isConnectable, selected }: NodeProps<FlowNode>) {
  const { subject, kind, color, shape, onOpen, canEdit } = data;
  const clickable = kind === "person" && onOpen !== undefined;

  return (
    <div
      className={`subject-node subject-node-${kind} subject-node-${shape}${
        selected ? " is-selected" : ""
      }`}
      style={{
        background: shape === "diamond" ? "transparent" : color,
        color: textColor(color),
      }}
      // Mouse clicks open the panel through React Flow's onNodeClick, which tells a click
      // from a drag; the keyboard opens it here.
      role={clickable ? "button" : undefined}
      tabIndex={clickable ? 0 : undefined}
      onKeyDown={
        clickable
          ? (event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onOpen();
              }
            }
          : undefined
      }
    >
      {shape === "diamond" && (
        <svg
          className="subject-node-diamond-shape"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <polygon points="50,0 100,50 50,100 0,50" fill={color} />
        </svg>
      )}
      <span className="subject-node-label">{subject.name}</span>
      {/* React Flow draws an edge only when both endpoints have handles. Viewers get
          the same handles, made non-connectable, so read-only graphs still show edges. */}
      <Handle
        id="target"
        type="target"
        position={Position.Top}
        isConnectable={canEdit === true && isConnectable}
        className="subject-connector"
      />
      <Handle
        id="source"
        type="source"
        position={Position.Bottom}
        isConnectable={canEdit === true && isConnectable}
        className="subject-connector"
        title={canEdit ? "Drag to another node to make a relationship" : undefined}
      />
    </div>
  );
}
