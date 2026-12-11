import { useState } from "react"
import { checkForUpdates } from "../../systems/updater"
import type { UpdateOutcome } from "../../../shared/updateRpc"
import { ActionButton, Row, Section } from "./controls"

const OUTCOME_TINT: Partial<Record<UpdateOutcome, string>> = {
  error: "text-[#ff6b74]",
  "up-to-date": "text-[#51a7d5]",
  updating: "text-[#51a7d5]",
}

export function UpdatesTab() {
  const [checking, setChecking] = useState(false)
  const [message, setMessage] = useState("")
  const [outcome, setOutcome] = useState<UpdateOutcome | null>(null)
  const check = async () => {
    if (checking) return
    setChecking(true)
    setOutcome(null)
    setMessage("Checking for updates…")
    const result = await checkForUpdates()
    setOutcome(result.outcome)
    setMessage(result.message)
    setChecking(false)
  }
  const tint = outcome ? (OUTCOME_TINT[outcome] ?? "") : ""
  return (
    <Section title="Updates">
      <Row
        label="Check for updates"
        hint={message ? <span className={tint}>{message}</span> : ""}
      >
        <ActionButton onClick={check} disabled={checking}>
          {checking ? "Checking…" : "Check now"}
        </ActionButton>
      </Row>
    </Section>
  )
}
