export function App() {
  return (
    <main style={{ fontFamily: "system-ui, sans-serif", maxWidth: 960, margin: "40px auto", padding: "0 20px" }}>
      <h1>MyCondos Dashboard</h1>
      <p>Multi-Channel Condo Posting, Repost Scheduler &amp; Lead Alert Platform (Phase 1 Starter)</p>
      <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 16, marginTop: 24 }}>
        <div style={{ padding: 16, border: "1px solid #e2e8f0", borderRadius: 12 }}>
          <div style={{ fontSize: 13, color: "#64748b" }}>ห้องทั้งหมด (Properties)</div>
          <div style={{ fontSize: 28, fontWeight: 700, marginTop: 6 }}>0</div>
        </div>
        <div style={{ padding: 16, border: "1px solid #e2e8f0", borderRadius: 12 }}>
          <div style={{ fontSize: 13, color: "#64748b" }}>โพสต์ที่ออนไลน์ (Active)</div>
          <div style={{ fontSize: 28, fontWeight: 700, marginTop: 6 }}>0</div>
        </div>
        <div style={{ padding: 16, border: "1px solid #e2e8f0", borderRadius: 12 }}>
          <div style={{ fontSize: 13, color: "#64748b" }}>ใกล้หมดอายุ / รอรีโพสต์</div>
          <div style={{ fontSize: 28, fontWeight: 700, marginTop: 6, color: "#d97706" }}>0</div>
        </div>
        <div style={{ padding: 16, border: "1px solid #e2e8f0", borderRadius: 12 }}>
          <div style={{ fontSize: 13, color: "#64748b" }}>คนสนใจใหม่ (New Leads)</div>
          <div style={{ fontSize: 28, fontWeight: 700, marginTop: 6, color: "#16a34a" }}>0</div>
        </div>
      </section>
    </main>
  );
}
