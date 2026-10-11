export function LoadingScreen({ text }: { text: string }) {
  return (
    <div className="loading">
      <div className="loading-card">
        <div className="loading-train">
          <span />
          <span />
          <span />
        </div>
        <div className="loading-title">Ferrovias Horizonte</div>
        <div className="loading-text">{text}</div>
      </div>
    </div>
  );
}
