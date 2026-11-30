# CubeTech QR Event Check-In

A QR-based event registration and check-in system built with **Node.js (Express)** and **MySQL**. It provides event registration, QR ticket generation, email ticket delivery, attendee management, and real-time door check-in for event staff.

The application is configured for Cebu local time using **Asia/Manila (UTC+8)**.

## Tech Stack

- **Backend:** Node.js, Express.js
- **Database:** MySQL
- **Authentication:** bcryptjs, express-session
- **QR Code Generation:** qrcode
- **Email Delivery:** Nodemailer
- **Frontend:** HTML, CSS, JavaScript

## Project Structure

```
event-qr-checkin/
├── db/
│   ├── schema.sql
│   └── seed.sql
├── public/
│   └── css/
│       └── styles.css
├── src/
│   ├── config/
│   │   └── db.js
│   ├── middleware/
│   │   └── auth.js
│   ├── routes/
│   │   ├── attendee.js
│   │   └── staff.js
│   ├── utils/
│   │   ├── mailer.js
│   │   ├── ticket.js
│   │   └── time.js
│   ├── views/
│   │   ├── visitor/
│   │   │   ├── events.html
│   │   │   ├── event-detail.html
│   │   │   └── ticket.html
│   │   └── staff/
│   │       ├── login.html
│   │       ├── checkin.html
│   │       ├── attendees.html
│   │       └── events.html
│   ├── app.js
│   └── server.js
├── .env
├── .env.example
├── .gitignore
├── package.json
└── README.md
```

## Installation and Setup

### 1. Clone the Repository

```
git clone <repository-url>
cd event-qr-checkin
```

### 2. Install Dependencies

```
npm install
```

### 3. Configure Environment Variables

Create a `.env` file by copying the provided `.env.example`.

**Windows PowerShell:**

```
Copy-Item .env.example .env
```

**macOS / Linux:**

```
cp .env.example .env
```

Configure your local MySQL credentials, session secret, and SMTP settings inside `.env`.

**Example SMTP Configuration:**

```
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your-email@gmail.com
SMTP_PASS=your-16-char-app-password
SMTP_FROM="CubeTech Events <your-email@gmail.com>"
```

**Note:** If you're using Gmail, generate an App Password and use it as your `SMTP_PASS`. Do not use your regular Gmail password.

### 4. Initialize the MySQL Database

1. Open your MySQL client or MySQL Workbench.
2. Create the database named `event_qr_checkin`.
3. Execute `db/schema.sql` to create the required tables.
4. Execute `db/seed.sql` to insert the initial sample data.

### 5. Start the Development Server

```
npm run dev
```

Once the server is running, access the application using the following URLs.

## Application Access

| Portal         | URL                                                                    |
| -------------- | ---------------------------------------------------------------------- |
| Visitor Portal | [http://localhost:3000/](http://localhost:3000/)                       |
| Staff Login    | [http://localhost:3000/staff/login](http://localhost:3000/staff/login) |

### Demo Staff Account

| Credential | Value           |
| ---------- | --------------- |
| Username   | `admin`         |
| Password   | `StaffPass123!` |

**Security Notice:** The demo credentials are for local development and testing only. Change the default password before deploying the application to production.

---

## Features and Verification Checklist

| # | Feature / Scenario                                                  | Expected Result                                                                                                                                                                              | Status  |
| - | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| 1 | Upcoming Events (`/`)                                               | Displays published events using Cebu local time (Asia/Manila), 12-hour AM/PM format, event capacity, available slots, and open-event filters.                                                | Updated |
| 2 | Full Event State                                                    | Seeded full events display a "Full" status, with registration buttons and inputs disabled.                                                                                                   | Pending |
| 3 | Attendee Registration                                               | Validates attendee name, email, and 11-digit `09XXXXXXXXX` mobile number; prevents duplicate email registrations per event; generates ticket code and QR code; sends ticket through email.   | Updated |
| 4 | Ticket Lookup (`/ticket`)                                           | Retrieves tickets using ticket code and email or mobile number. Displays "Ticket not found" when the information does not match.                                                             | Pending |
| 5 | Staff Route and History Protection                                  | Redirects unauthenticated users to `/staff/login`. Implements no-store headers, `pageshow` handling, and Backspace navigation protection to prevent accessing staff pages after logout.      | Updated |
| 6 | Door Check-In and Walk-In (`/staff/checkin`)                        | Displays green for successful check-ins, yellow for already checked-in tickets with the first check-in time, and red for invalid tickets. Supports walk-in pass issuance and email delivery. | Updated |
| 7 | Attendee and Event Management (`/staff/attendees`, `/staff/events`) | Displays registered and checked-in totals, filters attendees, cancels registrations with email notifications, and allows staff to manage events.                                             | Updated |

### Status Legend

- **Updated** – Implemented or updated.
- **Pending** – Still requires implementation or verification.

---

## Timezone Configuration

The application uses the following timezone configuration:

| Setting     | Value                  |
| ----------- | ---------------------- |
| Timezone    | `Asia/Manila`          |
| UTC Offset  | `UTC+8`                |
| Time Format | 12-hour format (AM/PM) |
| Locale      | Cebu / Philippines     |

All event schedules and check-in timestamps should follow Philippine Standard Time.

---

## Environment and Security

- Store sensitive credentials in `.env`.
- Never commit `.env` to the repository.
- Use `.env.example` as a reference for required environment variables.
- Use hashed passwords through `bcryptjs`.
- Protect staff-only routes using authentication middleware.
- Use secure session configuration when deploying to production.
- Configure HTTPS and secure cookies for production environments.

---

## Development Notes

- Ensure MySQL is running before starting the application.
- Verify SMTP credentials before testing email delivery.
- Use the seeded database records for initial testing.
- Make sure the system clock and database timezone settings are properly configured.
- Test registration, ticket lookup, and check-in workflows before production deployment.


## Application Access

| Portal         | Production URL (Railway)                                                                                   | Local Development URL                                                  |
| -------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Visitor Portal | [https://event-qr-checkin-production.up.railway.app/](https://event-qr-checkin-production.up.railway.app/) | [http://localhost:3000/](http://localhost:3000/)                       |
| Staff Login    | [https://event-qr-checkin-production.up.railway.app/staff/login](https://event-qr-checkin-production.up.railway.app/staff/login) | [http://localhost:3000/staff/login](http://localhost:3000/staff/login) |

### Demo Staff Account

| Credential | Value           |
| ---------- | --------------- |
| Username   | `admin`         |
| Password   | `StaffPass123!` |

**Security Notice:** The demo credentials are provided for evaluation and testing. Change the default password before long-term production use.

---

## Features and Verification Checklist

| # | Feature / Scenario                                                  | Expected Result                                                                                                                                                                              | Status    |
| - | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| 1 | Upcoming Events (`/`)                                               | Displays published events using Cebu local time (Asia/Manila), 12-hour AM/PM format, event capacity, available slots, and open-event filters.                                                | Completed |
| 2 | Full Event State                                                    | Full events display a "Full" status, with registration buttons and inputs disabled.                                                                                                          | Completed |
| 3 | Attendee Registration                                               | Validates attendee name, email, and 11-digit `09XXXXXXXXX` mobile number; prevents duplicate email registrations per event; generates ticket code and QR code; sends ticket through email.   | Completed |
| 4 | Ticket Lookup (`/ticket`)                                           | Retrieves tickets using ticket code and email or mobile number. Displays "Ticket not found" when the information does not match.                                                             | Completed |
| 5 | Staff Route and History Protection                                  | Redirects unauthenticated users to `/staff/login`. Implements no-store headers, `pageshow` handling, and Backspace navigation protection to prevent accessing staff pages after logout.      | Completed |
| 6 | Door Check-In and Walk-In (`/staff/checkin`)                        | Displays green for successful check-ins, yellow for already checked-in tickets with the first check-in time, and red for invalid tickets. Supports walk-in pass issuance and email delivery. | Completed |
| 7 | Attendee and Event Management (`/staff/attendees`, `/staff/events`) | Displays registered and checked-in totals, filters attendees, cancels registrations with email notifications, and allows staff to manage events.                                             | Completed |

---

**CubeTech QR Event Check-In**

*Simplifying event registration, ticketing, and attendance tracking through QR technology.