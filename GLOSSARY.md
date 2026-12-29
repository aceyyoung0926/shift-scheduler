# 藥局排班

A pharmacy's six-week rotating roster: staff register leave ahead of each period, the roster is built and published, and absences after publishing are applied for on forms.

## Language

### Leave

**休假登記** (leave registration):
Reserving days off for the *next* period during its registration window, before the roster is built; first come, first served under daily caps.
_Avoid_: 預約休假, 排休

**指定休假** (designated leave):
A day off chosen through 休假登記, counted against the per-period allowance. Equals 「休假」 on the paper 請假單.
_Avoid_: 休假 (as a type name), 例休

**特休 / 年假** (paid leave):
Paid leave types; registered through 休假登記 but only take effect once the manager approves.

**額滿協調 / 協調需求** (leave coordination):
What a colleague sends, during 休假登記, for a day whose places for their role are all taken: everyone of the role holding a place is asked to give up their day. One agrees = the day changes hands; nobody does = 協調不成, and the 店長 or the 主管 decides (approving = 店長代登記 past the cap). Only for 指定休假 / 特休 / 年假; not for 請假單 or 單班休.
_Avoid_: 換班申請, 換假, 請店長加名額

**單班休：休早班 / 休晚班** (single shift off):
A colleague's own choice, during 休假登記, not to be put on one shift of a day; effective at once. 休早班 = 不排早班 (may still work 晚班). Not leave: it uses no 指定休假 day and no daily leave place. The same data as the 店長's 早班 / 晚班 marks on 預排休.
_Avoid_: 半天假, 請半天

**請假單** (leave application):
A formal application for absence that 休假登記 does not cover: any leave after the roster is published, or a type 休假登記 does not offer (事假, 病假, 喪假 …). One person never has both for the same day.
_Avoid_: 請假申請表, 假單

**出勤異常申請** (attendance exception):
A record of working time missed without leave (遲到, 早退) or made up afterwards (補時數). Never affects pay; counted yearly for performance review.
_Avoid_: 遲到早退原因申請表, 遲到單

**主管不在** (owner away):
A time the 主管 is out of the pharmacy, logged so staff (and later visitor bookings) can plan around it. Everybody sees the date and time, only the 主管 the note. Not leave: no approval, no payroll.
_Avoid_: 主管休假, 主管請假

**計薪假日** (paid holiday):
A 國定假日 that counts for pay only (SpecialDays 類型 of that name): staffed and scheduled like any ordinary day.
_Avoid_: 國定假日 for such a day in scheduling rules; there that word means minimum staffing.

### People

**店長** (store manager):
Builds and publishes the roster and gives the first approval on every leave request and application. The single "manager" account of v1 is the 店長.
_Avoid_: 主管 (for this person), 管理員, admin

**主管** (owner):
The pharmacy owner: gives the final approval and runs payroll. There is no separate HR role.
_Avoid_: 老闆, 人資, 負責人

**剩餘年假天數** (remaining 年假):
Per person, seen from one period: 2 per 年假季 minus the 年假 the system already holds in the season outside that period (自動), plus the 主管's signed adjustment (調整 ＋／−, AnnualQuota 天數, 期別 = `年假季:<初一>`). 補排年假 places up to 剩餘 − 已預排 (待補) on the days with the most people working; those rows are marked 來源 = 自動分配年假.
_Avoid_: 年假配額

**問題回報** (issue report):
A problem with the app or the punch clock that anybody signed in tells the 店長 / 主管, who set its status (未處理 / 處理中 / 已解決) and answer. Not a 請假單 or 出勤異常申請.
_Avoid_: 報修, 客訴, ticket
