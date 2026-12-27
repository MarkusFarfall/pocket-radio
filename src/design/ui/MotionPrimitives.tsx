import type { ReactNode } from "react";
import { cn } from "../../utils/cn";

/** Нулевой JS-оверхед: переходы вкладок работают на GPU-композиторе через CSS keyframes. */
export function MotionRoot({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

/** Плавное появление контента вкладки на GPU-композиторе (opacity + transform, 0 КБ JS). */
export function PageTransition({
  pageKey,
  children,
  className,
}: {
  pageKey: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div key={pageKey} className={cn("tab-enter", className)}>
      {children}
    </div>
  );
}
