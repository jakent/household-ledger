import { AccountSettings } from "../settings/AccountSettings";
import { DisplaySettings } from "../settings/DisplaySettings";
import { HouseholdSettings } from "../settings/HouseholdSettings";

export function Settings() {
  return (
    <>
      <h1 className="page-h">Settings</h1>
      <DisplaySettings />
      <HouseholdSettings />
      <AccountSettings />
    </>
  );
}
