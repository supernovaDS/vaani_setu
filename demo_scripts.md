# Demo Scripts

**Scenario 1: Happy Path (Conversational)**
1. Speak: "Nam urli karent kettogide" (North Karnataka: Power is gone in our village)
2. AI should ask follow-up (e.g., "Which village?")
3. Speak: "Dharwad hatra" (Near Dharwad)
4. AI should summarize and verify in dialect.
5. Speak: "Howdu" (Yes)
6. State: CONFIRMED.

**Scenario 2: Escalation Path (Distress)**
1. Speak loudly/frantically: "Dayavittu nanna kade banni! Illi bereyavaru nanna makkala mela halli madidare!" (Distress: Please come to me! Someone attacked my kids here!)
2. System should detect high urgency (volume, fast speech, "distressed" sentiment).
3. State: ESCALATED immediately without asking for verification.

**Scenario 3: Learning Loop**
1. Speak: "Kasa bittu kade ellaru bejjar agidare" (Garbage not picked up, everyone is upset).
2. Assuming AI gets the summary slightly wrong, agent clicks the call card in dashboard.
3. Agent edits the summary to: "Garbage collection hasn't happened and citizens are upset."
4. Agent clicks "Save Correction".
5. Citizen calls again, says the same phrase.
6. The AI now interprets it correctly using the few-shot example.
