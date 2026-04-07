import type React from "react";

interface ActressContextMenuState {
  name: string;
  x: number;
  y: number;
}

interface ActressContextMenuProps {
  menu: ActressContextMenuState;
  onClose: () => void;
  onSetPhoto: () => void;
  onRemovePhoto: () => void;
  onViewTitles: () => void;
}

export function ActressContextMenu({ menu, onClose, onSetPhoto, onRemovePhoto, onViewTitles }: ActressContextMenuProps) {
  const { name, x, y } = menu;
  return (
    <div
      className="ctx-backdrop"
      onClick={onClose}
      onContextMenu={(e) => { e.preventDefault(); onClose(); }}
    >
      <ul
        className="ctx-menu"
        onClick={(e) => e.stopPropagation()}
        style={{ left: x, top: y }}
      >
        <li className="ctx-title">{name}</li>
        <li className="ctx-sep" />
        <li>
          <button className="ctx-item" onClick={onViewTitles} type="button">
            ▶ View titles
          </button>
        </li>
        <li className="ctx-sep" />
        <li>
          <button className="ctx-item" onClick={onSetPhoto} type="button">
            🖼️ Set photo
          </button>
        </li>
        <li>
          <button className="ctx-item" onClick={onRemovePhoto} type="button">
            ❌ Remove photo
          </button>
        </li>
      </ul>
    </div>
  );
}
