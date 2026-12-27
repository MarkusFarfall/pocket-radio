import type { ReactNode } from "react";
import {
  DndContext,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical } from "lucide-react";
import { cn } from "../../utils/cn";

export function SortableContainer({
  ids,
  disabled,
  onReorder,
  children,
}: {
  ids: string[];
  disabled?: boolean;
  onReorder: (fromIndex: number, toIndex: number) => void;
  children: ReactNode;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 140, tolerance: 6 } })
  );

  if (disabled) return <>{children}</>;

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = ids.indexOf(String(active.id));
    const newIndex = ids.indexOf(String(over.id));
    if (oldIndex >= 0 && newIndex >= 0 && oldIndex !== newIndex) {
      onReorder(oldIndex, newIndex);
    }
  };

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        {children}
      </SortableContext>
    </DndContext>
  );
}

export function SortableRow({
  id,
  enabled,
  className,
  style,
  children,
}: {
  id: string;
  enabled: boolean;
  className?: string;
  style?: React.CSSProperties;
  children: (handle: ReactNode) => ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled: !enabled,
  });

  const mergedStyle: React.CSSProperties = {
    ...style,
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 20 : undefined,
    position: isDragging ? "relative" : undefined,
  };

  const handle = enabled ? (
    <button
      type="button"
      {...attributes}
      {...listeners}
      aria-label="Перетащить"
      className="grid h-9 w-7 shrink-0 cursor-grab touch-none place-items-center rounded-lg text-muted/70 transition hover:bg-surface-2 hover:text-ink active:cursor-grabbing"
    >
      <GripVertical size={16} />
    </button>
  ) : null;

  return (
    <div
      ref={setNodeRef}
      style={mergedStyle}
      className={cn(className, isDragging && "rounded-xl bg-surface-2/90 shadow-lg ring-1 ring-accent/35")}
    >
      {children(handle)}
    </div>
  );
}
