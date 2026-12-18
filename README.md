# Buddy Queries Handler — WhatsApp Agent

Nauman Boss ka personal WhatsApp agent. Text aur voice message ka jawab deta hai.
Call, image aur video ka jawab nahi deta.

## Chalana
1. `.env.example` ko copy kar ke `.env` banao
2. `.env` me apni **Groq** API key lagao: `GROQ_API_KEY=` ke aagay apni key
   - Yehi key chat ke jawab aur voice sunne (Whisper), dono ke liye hai
3. `npm install`
4. `npm start` — terminal me QR code aaye ga
5. WhatsApp > Linked Devices se QR scan karo — agent connect ho jaye ga

Note: agent har waqt chalna chahiye, is liye PC ya server on rehna chahiye.
Appwrite par ye nahi chalega.

## Notes
- Apni notes ki PDF apne WhatsApp ke **Yourself** chat me bhejo — agent khud save kar le ga
- PDF ka naam wazeh rakho, maslan `database-notes.pdf`
- Koi notes mange ga to agent save shuda PDF bhej de ga
- Notes na milein to agent keh de ga: abhi notes nahi bane, jab Nauman Boss banayen ge to bhej dein ge

## Commands (sirf apne Yourself chat me likho)
- `/stop` — agent ruk jaye ga
- `/start` — agent phir chal pare ga
- `/TodayInstruction aaj mein university hun, shaam ko free hun` — aaj ki instruction save ho jaye gi, koi pooche Nauman kahan hai to agent isi hisaab se jawab de ga
- `/ChangePersonalInfo mein software engineer, AI engineer aur agentic AI engineer hun` — apne baare me maloomat update ho jaye gi

## Rules
- Koi pooche tum kon ho: agent kahe ga "Main Buddy Queries Handler hun, Nauman Boss ka personal agent."
- Din me koi pooche Nauman kahan hai: "Nauman Boss busy hain, kaam kar rahe hain"
- Raat ko (11 baje se subah 7 tak): "Nauman Boss so rahe hain, subah uth kar reply karen ge"
- Group me agent sirf tab jawab de ga jab Nauman ko tag kiya jaye ya naam le kar baat ki jaye (Nauman / نعمان waghera). Bina tag ke group ki aam baaton me nahi bole ga
- Guardrails: personal maloomat nahi bataye ga, Nauman ki taraf se waada nahi kare ga, gali ka jawab gali se nahi de ga, notes ke ilawa file/paisay nahi bheje ga

## System prompt
- `system-prompt.txt` me agent ka prompt hai, apni marzi se badal sakte ho
