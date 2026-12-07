import { computed, onMounted, onScopeDispose, shallowRef, watch, type CSSProperties, type Ref } from "vue";
import type { AIOverlayAnchor } from "../types/ai";

type Size = { width: number; height: number };
type Viewport = Size & { left: number; top: number };
type Placement = "above" | "below";
const MARGIN = 8;

function readViewport(): Viewport {
  const visual = window.visualViewport;
  return {
    left: visual?.offsetLeft ?? 0,
    top: visual?.offsetTop ?? 0,
    width: visual?.width ?? window.innerWidth,
    height: visual?.height ?? window.innerHeight,
  };
}

export function fitAIOverlay(anchor: AIOverlayAnchor, size: Size, viewport: Viewport, placement: Placement) {
  const maxWidth = Math.max(1, viewport.width - MARGIN * 2);
  const maxHeight = Math.max(1, viewport.height - MARGIN * 2);
  const leftEdge = viewport.left + MARGIN;
  const topEdge = viewport.top + MARGIN;
  const rightEdge = leftEdge + maxWidth;
  const bottomEdge = topEdge + maxHeight;
  const width = Math.min(size.width, maxWidth);
  const height = Math.min(size.height, maxHeight);
  const above = anchor.top - height - MARGIN;
  const below = anchor.bottom + MARGIN;
  const preferred = placement === "above" ? above : below;
  const alternative = placement === "above" ? below : above;
  const fits = (top: number) => top >= topEdge && top + height <= bottomEdge;
  const target = !fits(preferred) && fits(alternative) ? alternative : preferred;

  return {
    top: Math.max(topEdge, Math.min(target, bottomEdge - height)),
    left: Math.max(leftEdge, Math.min(anchor.left, rightEdge - width)),
    maxWidth,
    maxHeight,
  };
}

export function useAIOverlayPosition(
  element: Ref<HTMLElement | null>,
  getAnchor: () => AIOverlayAnchor | undefined,
  placement: Placement,
) {
  const viewport = shallowRef(readViewport());
  const size = shallowRef<Size>();

  function measure() {
    const node = element.value;
    size.value = node ? { width: node.offsetWidth, height: node.offsetHeight } : undefined;
  }

  function handleViewportChange() {
    viewport.value = readViewport();
    measure();
  }

  watch(element, (node, _, onCleanup) => {
    measure();
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    onCleanup(() => observer.disconnect());
  }, { flush: "post" });

  onMounted(() => {
    window.addEventListener("resize", handleViewportChange);
    window.visualViewport?.addEventListener("resize", handleViewportChange);
    window.visualViewport?.addEventListener("scroll", handleViewportChange);
  });
  onScopeDispose(() => {
    window.removeEventListener("resize", handleViewportChange);
    window.visualViewport?.removeEventListener("resize", handleViewportChange);
    window.visualViewport?.removeEventListener("scroll", handleViewportChange);
  });

  return computed<CSSProperties>(() => {
    const anchor = getAnchor();
    const fit = fitAIOverlay(
      anchor ?? { left: 0, top: 0, bottom: 0 },
      size.value ?? { width: 0, height: 0 },
      viewport.value, placement,
    );
    return {
      left: fit.left + "px",
      top: fit.top + "px",
      maxWidth: fit.maxWidth + "px",
      maxHeight: fit.maxHeight + "px",
      visibility: anchor && size.value ? "visible" : "hidden",
    };
  });
}
