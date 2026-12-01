import { Link } from 'react-router-dom';
import LegalPage from './LegalPage';

const PRIVACY = 'privacy@transtrack.online';

// Public privacy policy. Written for Kenya's Data Protection Act, 2019 and
// Google's API Services User Data Policy (needed for Google sign-in review).
export default function Privacy() {
  return (
    <LegalPage title="Privacy policy" updated="1 December 2026">
      <p>
        This policy explains what personal data Transtrack Kenya (&ldquo;Transtrack&rdquo;, &ldquo;we&rdquo;)
        handles when you use the website and app at transtrack.online, why, and the choices you have.
      </p>

      <h2>Who is responsible for your data</h2>
      <p>
        Transtrack provides transport management and live vehicle tracking to universities, schools and companies
        (&ldquo;organisations&rdquo;). Each organisation decides who uses Transtrack and for what, so it is the
        <strong> data controller</strong> for its members&rsquo; data, and Transtrack is its <strong>data processor</strong>.
        For your sign-in account itself, and for organisations that register with us, Transtrack is the controller.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li><strong>Google account details</strong> when you sign in with Google: your name, email address, profile photo and Google account ID. We do not receive your Google password, and we do not store Google access or refresh tokens.</li>
        <li><strong>Details your organisation records</strong>, such as your role, phone number, route and pickup stop; for drivers, licence details and documents.</li>
        <li><strong>Pupils&rsquo; details</strong> (schools only): name and the parents they are linked to, entered by the school or a parent. Pupils do not have accounts.</li>
        <li><strong>Vehicle location</strong>, sent from a driver&rsquo;s phone while the driver area of the app is open. We do not collect passengers&rsquo; or parents&rsquo; locations.</li>
        <li><strong>Ride bookings</strong>: the stop and run you choose and the days you skip.</li>
        <li><strong>Fleet records</strong>: vehicles, maintenance, inspections, defects, fuel purchases and fuel cards.</li>
        <li><strong>M-Pesa payments</strong>: amount, phone number, receipt number and status. We never see your M-Pesa PIN.</li>
        <li><strong>Technical data</strong>: basic server logs (time, address requested, IP address, browser type) used to keep the service secure and working.</li>
      </ul>

      <h2>How we use it</h2>
      <ul>
        <li>To run the transport service: show where vehicles are, plan routes and stop times, manage seats and bookings.</li>
        <li>To sign you in, keep your account secure and show you only your own organisation&rsquo;s data.</li>
        <li>To process transport fees through M-Pesa.</li>
        <li>To keep vehicles safe and legal: maintenance, inspections and document expiry reminders.</li>
        <li>To flag unusual fuel use, only when an organisation turns on fuel analysis. This runs on our own servers; no data is sent to outside AI services.</li>
        <li>To prevent abuse and fix problems.</li>
      </ul>
      <p>
        Our legal bases are performing the contract with you or your organisation, our and your organisation&rsquo;s
        legitimate interest in running safe transport, and legal obligations (for example payment records). We do not
        sell personal data, show advertising, or use your data to build marketing profiles.
      </p>

      <h2>Google user data</h2>
      <p>
        Transtrack&rsquo;s use of information received from Google APIs adheres to the{' '}
        <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noreferrer">
          Google API Services User Data Policy
        </a>, including the Limited Use requirements. We only request your basic profile (name, email, photo) to sign
        you in, and use it for nothing else.
      </p>

      <h2>Who we share it with</h2>
      <ul>
        <li><strong>People in your organisation</strong>, according to their role (for example, a parent sees their own child&rsquo;s bus, administrators see their organisation&rsquo;s fleet). Every organisation&rsquo;s data is kept separate from every other organisation&rsquo;s.</li>
        <li><strong>Service providers</strong> that help us run Transtrack: Google (sign-in), Safaricom (M-Pesa), Cloudflare (secure delivery of the website) and OpenStreetMap (map images, which receive the map area you view but not who you are).</li>
        <li><strong>Authorities</strong>, only where the law requires it.</li>
      </ul>
      <p>
        Some of these providers process data outside Kenya. Where that happens we rely on safeguards permitted by the
        Data Protection Act, 2019.
      </p>

      <h2>How we protect it</h2>
      <p>
        Connections are encrypted (HTTPS). Each organisation&rsquo;s data is isolated in the database by row-level
        security, access is limited by role, and sign-in sessions are short-lived and can be revoked. No system is
        perfectly secure; if a breach affects you, we will tell your organisation and the Data Protection Commissioner as
        the law requires.
      </p>

      <h2>How long we keep it</h2>
      <p>
        Vehicle location history is deleted automatically after 90 days (organisations can choose a shorter period).
        Other records are kept while your organisation uses Transtrack and deleted when the organisation asks, unless we
        must keep them longer by law (for example payment records).
      </p>

      <h2>Cookies and storage</h2>
      <p>
        We use one essential cookie to keep you signed in. It cannot be read by scripts and is only sent to our sign-in
        service. Your browser also stores your light/dark theme choice. We use no advertising or analytics cookies.
        Google may set its own cookies when you use &ldquo;Sign in with Google&rdquo;.
      </p>

      <h2>Your rights</h2>
      <p>
        Under Kenya&rsquo;s Data Protection Act you can ask to access, correct or delete your data, object to or restrict
        its use, and receive a copy in a portable format. For data your organisation manages, contact its transport office
        first; you can also write to us and we will help. If you are not satisfied, you can complain to the{' '}
        <a href="https://www.odpc.go.ke" target="_blank" rel="noreferrer">Office of the Data Protection Commissioner</a>.
      </p>

      <h2>Children</h2>
      <p>
        Transtrack is not for children to use directly. Schools record pupils so parents can follow their bus; pupils do
        not sign in. A parent can ask the school, or us, to correct or remove their child&rsquo;s details.
      </p>

      <h2>Changes to this policy</h2>
      <p>
        If we change this policy, we will update the date above, and tell you in the app before any important change
        applies. See also our <Link to="/terms">Terms of service</Link>.
      </p>

      <h2>Contact us</h2>
      <p>
        Privacy questions and requests: <a href={`mailto:${PRIVACY}`}>{PRIVACY}</a>.
      </p>
    </LegalPage>
  );
}
