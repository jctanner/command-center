# Gordon layout review

[Task 0344](../tasks/done/0344-gordon.md) followed a read-only review of Command at 1536×864, 1920×2160, 1066×1333 and 390×844. A short desktop window limited chat to 130 px. The unqualified Pause control referred to motion, while the banner referred to wake delivery. An empty decision inbox can coexist with an answered decision awaiting delivery.

Mocked three desktop layouts using fictional messages. Allocating a fixed viewport fraction to Focus left too little room for the orbit on a laptop. The implemented split instead divides space left after the composer and controls, subject to minimum heights. Short orbits place swarms on both sides of the eye. The phone keeps its existing tabs.

Only a deliberate preview click fetches worker history. Hover uses queue metadata. Unverified messages stay out of the preview, including when a broker changes sessions. No new APIs or background worker polls. Native logs already group consecutive completed calls. ACP retains its existing tool disclosure and shows the completed count.

Local fixture captures at 1536×864 and 1920×2160 are in `.local/reviews/gordon-0344/images/`. Files ending in `-final.png` show the built layouts. Preview captures end in `-preview.png`.
