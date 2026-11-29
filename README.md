# College Party Management System

A student event registration and food coupon application. The backend and the new persistence layer are Java; the supplied browser interface (HTML, CSS, and JavaScript) is retained. SQLite is stored in one local file, so a separate database server is not needed.

## Requirements

- JDK 11 or newer
- Maven 3.8 or newer (downloads the SQLite JDBC driver during the first build)

## Build and run

From this directory:

```text
mvn package
java -jar target/party-management-system.jar
```

Open <http://localhost:8080/>. On first run, the server creates `data/party-management.db` and inserts the sample events, registrations, and coupons. Changes are written to SQLite and remain after the server restarts. Keep this database file to retain the data; back it up while the server is stopped.

On recent JDKs that warn about SQLite's native access, add `--enable-native-access=ALL-UNNAMED` before `-jar` to silence the warning.

Optional command-line arguments are the port, web root, and database file, in that order. For example:

```text
java -jar target/party-management-system.jar 8090 . /path/to/party-management.db
```

## Verify

The Java HTTP integration checks include an isolated temporary SQLite database and verify that parties, registrations, payment state, coupons, and redemption state reload from the database. Run after `mvn package`:

```text
java -cp target/test-classes:target/party-management-system.jar backend.ProjectSelfTest .
```

On Windows, replace the classpath colon with a semicolon. The checks also cover request validation, duplicate registration and coupon prevention, search, CORS preflight, HTTP method handling, and static page delivery.

## Database design

SQLite stores three tables: `parties`, `registrations`, and `coupons`. Primary keys prevent duplicate party, student, and coupon identifiers. A database uniqueness constraint prevents the same roll number registering for the same event twice. Coupon issuance and redemption update the coupon and linked registration inside a single database transaction.

The database file path defaults to `data/party-management.db`. It can be changed with the third command-line argument or the Java system property `party.db`.

## API

Write endpoints accept `application/x-www-form-urlencoded` bodies. API errors are JSON with a `success` flag and a readable `message`.

- `GET /api/parties` — list events
- `POST /api/parties` — add an event (`title`, `venue`, `date` as `YYYY-MM-DD`, `fee`, `menu`)
- `GET /api/registrations?query=...` — list or search registrations
- `POST /api/registrations` — register a student (`fullName`, `rollNo`, `department`, `semester`, `phone`, `email`, `partyId`, `mealPreference`; `source` is optional)
- `POST /api/coupons/issue` — issue a coupon for a pending registration (`studentId`)
- `POST /api/coupons/redeem` — redeem a coupon (`couponCode`)

## Limitations

This remains a demonstration application. Admin actions have no authentication or authorization, and CORS is open for the existing browser client. SQLite makes this suitable for local or small single-server use, but it is not configured for a multi-server deployment. Before real use, add account-based access control, HTTPS, and deployment-specific CORS restrictions. Existing frontend assets may still depend on third-party browser CDNs.
