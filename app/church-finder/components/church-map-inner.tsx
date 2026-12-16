"use client";

import { useEffect, useMemo, useState } from "react";

import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Marker, Popup, TileLayer } from "react-leaflet";

import { cn } from "@/lib/utils";
import { ChurchObservation } from "./church-observation";
import type { ChurchMapProps } from "./church-map";

import styles from "./church-map.module.css";
import { SafeMapContainer } from "./safe-map-container";

const DEFAULT_CENTER: [number, number] = [39.8283, -98.5795]; // Center of the contiguous US
const DEFAULT_ZOOM = 5;

const iconRetinaUrl = "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png";
const iconUrl = "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png";
const shadowUrl = "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png";

const DefaultIcon = L.icon({
  iconRetinaUrl,
  iconUrl,
  shadowUrl,
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  popupAnchor: [1, -34],
  shadowSize: [41, 41],
});

L.Marker.prototype.options.icon = DefaultIcon;

// Leaflet places popups after all markers in tab order. Wait for React's
// popup content to mount, then follow keyboard focus only if it hasn't moved.
function focusPopup({ target, popup }: L.PopupEvent) {
  const marker = (target as L.Marker).getElement();
  if (marker !== document.activeElement) return;
  requestAnimationFrame(() => {
    if (marker === document.activeElement && popup.isOpen()) {
      popup.getElement()?.querySelector<HTMLAnchorElement>("a[data-church-id]")?.focus({ preventScroll: true });
    }
  });
}

export function ChurchMapInner({ churches, onSelect, height, showingResults }: ChurchMapProps) {
  const [map, setMap] = useState<L.Map | null>(null);

  const markers = useMemo(() => churches.filter(
    (church) => typeof church.latitude === "number" && typeof church.longitude === "number"
  ), [churches]);

  const center = useMemo(() => {
    if (!markers.length) return DEFAULT_CENTER;
    const avgLat = markers.reduce((sum, item) => sum + (item.latitude ?? 0), 0) / markers.length;
    const avgLng = markers.reduce((sum, item) => sum + (item.longitude ?? 0), 0) / markers.length;
    return [avgLat, avgLng] as [number, number];
  }, [markers]);

  const resolvedHeight = height && height > 0 ? Math.max(height, 420) : 420;

  useEffect(() => {
    if (!map || !markers.length) return;

    if (markers.length === 1) {
      const onlyMarker = markers[0];
      map.setView([onlyMarker.latitude as number, onlyMarker.longitude as number], 11);
      return;
    }

    const bounds = L.latLngBounds(markers.map((church) => [church.latitude as number, church.longitude as number]));

    map.fitBounds(bounds.pad(0.2), { maxZoom: 11 });
  }, [map, markers]);

  useEffect(() => {
    map?.invalidateSize();
  }, [map, resolvedHeight]);

  return (
    <div
      className={cn("overflow-hidden rounded-lg border border-border bg-card/80", styles.mapShell)}
      style={{ height: resolvedHeight }}
    >
      {markers.length === 0 ? (
        <div className="flex h-full items-center justify-center text-sm text-foreground/80">
          No map data available for this set of churches.
        </div>
      ) : (
        <SafeMapContainer
          ref={setMap}
          center={center}
          zoom={DEFAULT_ZOOM}
          className="h-full w-full"
          style={{ height: resolvedHeight }}
        >
          {showingResults && <ChurchObservation step="results_viewed" />}
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          {markers.map((church) => (
            <Marker
              key={church.id}
              alt={church.name}
              position={[church.latitude as number, church.longitude as number]}
              eventHandlers={{ popupopen: focusPopup }}
            >
              <Popup maxWidth={240} maxHeight={260}>
                <a
                  data-church-id={church.id}
                  href={`/church-finder?church=${encodeURIComponent(church.id)}`}
                  aria-haspopup="dialog"
                  className="flex min-h-11 flex-col items-start gap-1 rounded-sm pr-5 text-sm [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  onClick={event => {
                    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                    event.preventDefault();
                    onSelect(church, event.currentTarget);
                  }}
                >
                  <span className="font-semibold leading-tight text-foreground underline underline-offset-2">{church.name}</span>
                  <span className="text-foreground/80">
                    {[church.city, church.state].filter(Boolean).join(", ") || "Location unknown"}
                  </span>
                  <span className="font-medium text-primary dark:text-sky-300 underline underline-offset-2">
                    View details
                  </span>
                </a>
              </Popup>
            </Marker>
          ))}
        </SafeMapContainer>
      )}
    </div>
  );
}
