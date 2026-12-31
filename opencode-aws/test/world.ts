import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { tmpdir } from "node:os"
import path from "node:path"

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const sha1 = (text: string) => createHash("sha1").update(text).digest("hex")
const iso = (time: number) => new Date(time).toISOString()

/** Stand-ins for AWS CLI and saml2aws, which change the files as the real ones do. They tell what they were asked in `ran.log`. */
const PROGRAMS = {
  aws: `
const [a, b] = args, opt = (name) => args[args.indexOf(name) + 1]
const token = (name) => home(".aws/sso/cache/" + sha1(name) + ".json")
const session = (profile) => (read(home(".aws/config")).split("[profile " + profile + "]")[1] || "").split("[")[0].match(/sso_session = (\\S+)/)?.[1]
const save = (name, minutes) => write(token(name), JSON.stringify({ accessToken: "token-" + Date.now(), refreshToken: "r", registrationExpiresAt: at(1e5), expiresAt: at(minutes) }))
if (a === "sso") {
  const name = opt("--sso-session")
  console.log("Attempting to open the login page in your default browser. If it does not open, use:\\n\\nhttps://oidc.eu-west-1.amazonaws.com/authorize?client_id=abc&state=" + name + "\\n")
  while (!exists(home("approve-" + name))) await wait(50)
  save(name, 60); console.log("Successfully logged into Start URL")
} else if (a === "sts") {
  const name = session(opt("--profile"))
  if (name && exists(home("alive-" + name))) save(name, 60)
  else if (name && Date.parse(JSON.parse(read(token(name)) || '{"expiresAt":"x"}').expiresAt) > Date.now()) {}
  else if (name || opt("--profile") === "revoked") { console.error("The SSO session associated with this profile has expired"); process.exit(255) }
  console.log("{}")
} else if (b === "export-credentials") console.log(JSON.stringify({ Version: 1, AccessKeyId: "NEWID", SecretAccessKey: "NEW/SECRET", SessionToken: "NEWTOKEN", Expiration: at(480) }))`,
  saml2aws: `
const opt = (name) => args[args.indexOf(name) + 1], name = opt("--profile")
if (args.includes("--skip-prompt") && name === "nopass") { console.error("Response did not contain a valid SAML assertion.\\nPlease check that your username and password is correct."); process.exit(1) }
if (name === "broken") { console.error("Error authenticating to IdP.: dial tcp: https://login.example.com/x?secret=1 no such host"); process.exit(1) }
console.log("Phone approval required. Entropy is: 42")
while (!exists(home("approve-" + name))) await wait(50)
const file = home(".aws/credentials"), text = read(file).split(/(?=^\\[)/m).filter((part) => !part.startsWith("[" + name + "]")).join("")
write(file, text + "[" + name + "]\\naws_access_key_id = SAMLID\\naws_secret_access_key = S\\naws_session_token = T\\nx_security_token_expires = " + at(480) + "\\n")`,
}
const PRELUDE = `
import { appendFileSync, existsSync as exists, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { createHash } from "node:crypto"
import path from "node:path"
const args = process.argv.slice(2), home = (file) => path.join(process.env.HOME, file), wait = (ms) => new Promise((done) => setTimeout(done, ms))
const read = (file) => exists(file) ? readFileSync(file, "utf8") : "", write = (file, text) => (mkdirSync(path.dirname(file), { recursive: true }), writeFileSync(file, text))
const sha1 = (text) => createHash("sha1").update(text).digest("hex"), at = (minutes) => new Date(Date.now() + minutes * 60000).toISOString()
appendFileSync(home("ran.log"), path.basename(process.argv[1]) + " " + args.join(" ") + (process.env.AWS_PROFILE ? " WITH AWS_PROFILE" : "") + "\\n")
`

export function makeHome(now = Date.now(), base = realpathSync(mkdtempSync(path.join(tmpdir(), "aws-")))) {
  const at = (file: string) => path.join(base, file)
  const put = (file: string, text: string, mode = 0o600) => {
    mkdirSync(path.dirname(at(file)), { recursive: true })
    writeFileSync(at(file), text, { mode })
    chmodSync(at(file), mode)
  }
  for (const [name, body] of Object.entries(PROGRAMS)) put(`aws-bin/${name}`, `#!${process.execPath}\n${PRELUDE}${body}\n`, 0o755)
  put(".aws/config", `# Mine
[default]
azure_tenant_id = t
azure_default_role_arn = arn:aws:iam::100000000001:role/Admin

[sso-session media-int]
sso_start_url = https://acme.awsapps.com/start
sso_region = eu-west-1
sso_registration_scopes = sso:account:access

[sso-session media-prod]
sso_start_url = https://acme.awsapps.com/start
sso_region = eu-west-1

[profile media-int]
sso_session = media-int
sso_account_id = 100000000002
sso_role_name = Developer
region = eu-west-1
s3 =
  max_concurrent_requests = 20

[profile media-prod]
sso_session = media-prod
sso_account_id = 100000000003
sso_role_name = ReadOnly

[profile media-reports]
role_arn = arn:aws:iam::100000000009:role/team/Reports
source_profile = media-int

[profile platform-int]
azure_tenant_id = t

[profile loop]
role_arn = arn:aws:iam::100000000009:role/X
source_profile = loop2

[profile loop2]
role_arn = arn:aws:iam::100000000009:role/X
source_profile = loop
`)
  put(".aws/credentials", `[media-int]
aws_access_key_id     = OLDID
aws_secret_access_key = OLDSECRET
aws_session_token     = OLDTOKEN
# a note of the user's

[platform-int]
aws_access_key_id = A
aws_secret_access_key = B
aws_session_token = C
x_security_token_expires = ${iso(now + 7 * HOUR + 12 * MINUTE + 5000)}

[platform-prod]
aws_access_key_id = A
aws_secret_access_key = B
aws_session_token = C
x_security_token_expires = ${iso(now - 9 * 24 * HOUR - MINUTE)}

[revoked]
aws_access_key_id = A
aws_secret_access_key = B
aws_session_token = C

[backup-bot]
aws_access_key_id = SECRETKEY1
aws_secret_access_key = SECRETKEY2
`)
  const saml = (name: string, number: number, role = "Admin") => `[${name}]\nname = ${name}\nprovider = AzureAD\nusername = someone@example.com\naws_profile = ${name}\nrole_arn = arn:aws:iam::${number}:role/${role}\n\n`
  put(".saml2aws", `[default]\nprovider = AzureAD\n\n` + saml("platform-int", 100000000004) + saml("platform-prod", 100000000005, "Operator") + saml("media-prod", 100000000003) + saml("nopass", 100000000006) + saml("broken", 100000000007))
  const token = (session: string, minutes: number, more: object = {}) => put(`.aws/sso/cache/${sha1(session)}.json`, JSON.stringify({ accessToken: "SECRETACCESS", expiresAt: iso(now + minutes * MINUTE + 5000), ...more }))
  token("media-int", 52, { refreshToken: "SECRETREFRESH", registrationExpiresAt: iso(now + 1000 * HOUR) })
  return { base, at, put, token, folders: [at("aws-bin"), "/bin", "/usr/bin"], remove: () => rmSync(base, { recursive: true, force: true }) }
}
