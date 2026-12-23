function Skeleton(props) {
  if (props.kind === "dashboard") {
    return (
      <div className="dash" aria-hidden="true">
        <div className="skeleton skeleton-stat" style={{ height: 140, borderRadius: 24 }}></div>
        <div className="grid-stats">
          {Array.from({ length: 8 }).map(function (_, i) {
            return <div key={i} className="skeleton-card"><div className="skeleton skeleton-row" style={{ width: "40%" }}></div><div className="skeleton skeleton-row" style={{ width: "70%", height: 28 }}></div></div>;
          })}
        </div>
        <div className="grid-2">
          <div className="skeleton-card"><div className="skeleton" style={{ height: 220 }}></div></div>
          <div className="skeleton-card"><div className="skeleton" style={{ height: 220 }}></div></div>
        </div>
      </div>
    );
  }
  return <div className={"skeleton " + (props.className || "")} style={{ height: props.height || 16, width: props.width || "100%" }}></div>;
}
export default Skeleton;
