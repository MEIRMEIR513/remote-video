# Remote Video — הזרמת סרטים מהמחשב לדפדפן

שרת Node קטן (בלי תלויות) שמזרים **קבצי וידאו מהמחשב שלך** לדפדפן, לניגון רגיל ב־HTML5.
זה לא דפדפן וירטואלי ולא שליטה מרחוק — פשוט ספריית סרטים אישית עם נגן.

## התחלה מהירה

```bash
VIDEO_DIR=~/Videos ./start.sh
```

השרת ידפיס כתובת עם טוקן, למשל `http://127.0.0.1:8080/?token=...` — פתח אותה בדפדפן.
אחרי הכניסה הראשונה הטוקן נשמר בעוגייה (HttpOnly) והכתובת מתנקה.

## משתני סביבה

| משתנה | ברירת מחדל | תיאור |
|---|---|---|
| `VIDEO_DIR` | `~/Videos` | התיקייה שממנה מזרימים (כולל תת־תיקיות) |
| `PORT` | `8080` | פורט. השרת מאזין ל־`127.0.0.1` בלבד |
| `TOKEN` | אקראי בכל הפעלה | טוקן קבוע לבחירתך |
| `REQUIRE_TOKEN` | דלוק | `REQUIRE_TOKEN=0` מכבה אימות — רק אם אתה מבין את הסיכון |

## פורמטים

- **ניגון ישיר:** mp4, webm, mov, m4v, ogv — עם תמיכה מלאה ב־HTTP Range (קפיצה בציר הזמן).
- **mkv / avi:** מוצגים ברשימה, אבל לא מתנגנים ישירות. אפשר להפעיל מצב המרה (`?mode=transcode`)
  שמזרים MP4 מקוטע דרך ffmpeg אם הוא מותקן. במצב המרה **אי אפשר לקפוץ** קדימה/אחורה,
  וההמרה צורכת CPU. אם ffmpeg לא מותקן, מתקבלת שגיאה ברורה (501).
- **כתוביות:** קובץ `.vtt` או `.srt` באותו שם ליד הסרט ייטען אוטומטית (SRT מומר ל־WebVTT תוך כדי).

## אבטחה

- אימות **דלוק כברירת מחדל** עם טוקן אקראי שמודפס בהפעלה. השוואת הטוקן היא timing-safe.
- הטוקן עובר ב־URL פעם אחת בלבד, ואז נשמר בעוגיית HttpOnly + SameSite=Lax.
- רק קבצים בתוך `VIDEO_DIR` ורק סיומות וידאו מוכרות מוגשים. נתיבים עם `../`
  וקישורים סימבוליים שיוצאים מהתיקייה נחסמים.
- השרת מאזין ל־localhost בלבד. לגישה מבחוץ השתמש ב־tunnel (למטה), לא בפתיחת פורט.

## גישה מרחוק עם Dev Tunnel

```bash
bash install-http.sh
```

מתקין את Dev Tunnels CLI אם צריך, מבצע כניסת GitHub, מפעיל את השרת ומארח את הפורט.
ה־tunnel **אינו אנונימי** והאימות נשאר דלוק — עדיין צריך את ה־`?token=...` מההפעלה.

## בדיקות

```bash
npm test
```

---

## English (short)

Remote Video streams video **files** from your computer to your browser for normal
HTML5 playback — no virtual browser, no remote control. Node 18+, zero dependencies.

```bash
VIDEO_DIR=~/Videos ./start.sh   # prints http://127.0.0.1:8080/?token=...
```

Direct play: mp4/webm/mov/m4v/ogv with full HTTP Range seeking. mkv/avi are listed
and can be transcoded on the fly with ffmpeg (`?mode=transcode`, fragmented MP4,
no seeking). Sidecar `.vtt`/`.srt` subtitles load automatically (SRT is converted
to WebVTT). Auth is on by default (random token, HttpOnly cookie after first use);
path traversal and symlink escapes are blocked; the server binds to 127.0.0.1 only.
`bash install-http.sh` exposes it through an authenticated Microsoft Dev Tunnel.
