/* Single-series charts drawn with plain HTML: one hue, thin bars, the value at the bar's end,
   and a tooltip on hover or keyboard focus. items: [{ l: short label, full: full name, v: number }] */
import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { num } from '../lib/format';

function ChartTip({ value, label, x, y }) {
  const ref = useRef(null);
  const [pos, setPos] = useState({ left: x + 12, top: y + 18 });
  useLayoutEffect(() => {
    const el = ref.current;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    setPos({
      left: Math.max(8, Math.min(window.innerWidth - w - 8, x + 12)),
      top: y + 18 + h > window.innerHeight ? y - h - 10 : y + 18,
    });
  }, [x, y, value, label]);
  return createPortal(<div className="tip" ref={ref} style={pos} role="tooltip"><b>{value}</b><span>{label}</span></div>, document.body);
}

/** Returns [propsFor(value, label), tooltipNode]. Spread the props on each mark. */
function useTip() {
  const [tip, setTip] = useState(null);
  const propsFor = (value, label) => ({
    tabIndex: 0,
    onPointerMove: (e) => setTip({ value, label, x: e.clientX, y: e.clientY }),
    onPointerLeave: () => setTip(null),
    onFocus: (e) => {
      const r = e.currentTarget.getBoundingClientRect();
      setTip({ value, label, x: r.left + r.width / 2, y: r.bottom - 14 });
    },
    onBlur: () => setTip(null),
  });
  return [propsFor, tip && <ChartTip {...tip} />];
}

const peak = (items) => Math.max(1, ...items.map((x) => x.v));

export function HBars({ items, unit, labelWidth = 60 }) {
  const [tipProps, tip] = useTip();
  const max = peak(items);
  return (
    <div className="hbars" style={{ '--lw': labelWidth + 'px' }}>
      {items.map((x) => (
        <div className="hbar" key={x.l} {...tipProps(`${num(x.v)} ${unit}`, x.full)}>
          <span className="hbar-l">{x.l}</span>
          <span className="hbar-t">
            <i className="hbar-f" style={{ width: `calc((100% - 56px) * ${(x.v / max).toFixed(4)})` }} />
            <span className="hbar-v">{num(x.v)}</span>
          </span>
        </div>
      ))}
      {tip}
    </div>
  );
}

export function ColChart({ items, unit }) {
  const [tipProps, tip] = useTip();
  const max = peak(items);
  return (
    <>
      <div className="colsplot">
        {items.map((x) => (
          <div className="col" key={x.l} {...tipProps(`${num(x.v)} ${unit}`, x.full)}>
            <span className="col-v">{num(x.v)}</span>
            <i style={{ height: Math.max(2, Math.round((x.v / max) * 168)) }} />
          </div>
        ))}
      </div>
      <div className="colsx">{items.map((x) => <span key={x.l}>{x.l}</span>)}</div>
      {tip}
    </>
  );
}
