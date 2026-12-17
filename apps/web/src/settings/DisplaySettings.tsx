import { usePreferences, useSetPreferences } from "../api/hooks";
import { TEXT_SIZES } from "../lib/display";

export function DisplaySettings() {
  const prefs = usePreferences().data;
  const save = useSetPreferences();
  return (
    <section aria-labelledby="display-h" className="settings-section">
      <h2 id="display-h" className="section-h">Display</h2>
      <fieldset className="pad tight">
        <legend>Text size</legend>
        <div className="radios">
          {TEXT_SIZES.map((s) => (
            <label key={s.step} className="radio">
              <input type="radio" name="text-size" checked={prefs?.textSize === s.step} onChange={() => save.mutate({ textSize: s.step })} />
              <span>{s.label}</span>
            </label>
          ))}
        </div>
        <p className="mute small">Sizes are relative to your device’s own text size.</p>
      </fieldset>
      <Switch label="Bold text" on={prefs?.bold ?? false} onChange={(bold) => save.mutate({ bold })} />
      <Switch label="Higher contrast" on={prefs?.highContrast ?? false} onChange={(highContrast) => save.mutate({ highContrast })} />
    </section>
  );
}

function Switch({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="set-row">
      <span className="grow">{label}</span>
      <button type="button" role="switch" aria-checked={on} aria-label={label} className={`toggle${on ? " on" : ""}`} onClick={() => onChange(!on)} />
    </div>
  );
}
