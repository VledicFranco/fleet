// How a computer joins this hub: the command to run on it, whole. No button copies it: the token is not in it (the page
// never has it), and pasted without one it connects nothing.
export function ConnectComputer() {
  return (
    <div className="connect-computer" data-testid="connect-computer">
      <pre className="snippet">FLEET_HUB_URL={location.protocol === 'https:' ? 'wss' : 'ws'}://{location.host} FLEET_NODE_TOKEN=… npm run node</pre>
      <p className="field-hint">FLEET_NODE_TOKEN is the one your hub was started with.</p>
    </div>
  );
}
