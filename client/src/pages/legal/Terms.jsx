import { Link } from 'react-router-dom';
import LegalPage from './LegalPage';

const SUPPORT = 'support@transtrack.online';

// Public terms of service.
export default function Terms() {
  return (
    <LegalPage title="Terms of service" updated="1 December 2026">
      <p>
        These terms apply to the Transtrack Kenya website and app at transtrack.online (&ldquo;Transtrack&rdquo;).
        By signing in or using Transtrack you agree to them. If you use Transtrack for an organisation, you confirm you
        are allowed to accept these terms for it.
      </p>

      <h2>The service</h2>
      <p>
        Transtrack helps universities, schools and companies (&ldquo;organisations&rdquo;) run transport: routes and
        stops, live vehicle tracking, ride bookings, M-Pesa transport fees, fleet maintenance and fuel records. We may
        improve, change or remove features over time.
      </p>

      <h2>Accounts and access</h2>
      <ul>
        <li>You sign in with your own Google account. Keep it secure; you are responsible for activity under it.</li>
        <li>Each organisation decides who may use its space and what role they have. It can change or remove your access at any time.</li>
        <li>New organisations are reviewed before anyone can sign in to them. We may decline or suspend an organisation that breaks these terms.</li>
      </ul>

      <h2>Acceptable use</h2>
      <p>You agree not to:</p>
      <ul>
        <li>try to see another organisation&rsquo;s data, or get around access controls or security;</li>
        <li>enter false information, or add people&rsquo;s data without the right to do so;</li>
        <li>use Transtrack to break the law, harass anyone, or track people rather than vehicles;</li>
        <li>overload, disrupt, copy or reverse-engineer the service, or scrape it with automated tools.</li>
      </ul>

      <h2>Organisations&rsquo; responsibilities</h2>
      <p>
        An organisation is responsible for the people it invites and the data it puts into Transtrack, including having a
        lawful basis to process it under Kenya&rsquo;s Data Protection Act, 2019, and for telling its members how it uses
        Transtrack.
      </p>

      <h2>Drivers</h2>
      <p>
        Sharing the vehicle&rsquo;s location is part of the driver&rsquo;s job while the driver area is open. Never use
        the app in a way that distracts you while driving: stop safely first. Follow all traffic laws.
      </p>

      <h2>Live information is an estimate</h2>
      <p>
        Vehicle positions, arrival times and stop times depend on phone signal, GPS accuracy and traffic, and can be late
        or wrong. Do not rely on them alone where safety is at stake.
      </p>

      <h2>Payments</h2>
      <p>
        Transport fees are set by your organisation and paid through M-Pesa. Questions about charges, receipts or refunds
        go to your organisation, which is responsible for them.
      </p>

      <h2>Your data</h2>
      <p>
        You and your organisation keep ownership of the data you enter. We use it only to provide Transtrack, as set out in
        our <Link to="/privacy">Privacy policy</Link>.
      </p>

      <h2>Our property</h2>
      <p>
        Transtrack&rsquo;s software, design and name belong to us. You may use them only to use the service as intended.
      </p>

      <h2>Availability and disclaimers</h2>
      <p>
        We work to keep Transtrack available and accurate, but it is provided &ldquo;as is&rdquo; and &ldquo;as
        available&rdquo;, without guarantees of uninterrupted or error-free operation, to the extent Kenyan law allows.
      </p>

      <h2>Limitation of liability</h2>
      <p>
        To the extent Kenyan law allows, we are not liable for indirect or consequential losses, or for losses caused by
        inaccurate live information, outages or events outside our control. Nothing in these terms limits liability that
        cannot be limited by law.
      </p>

      <h2>Suspension and ending</h2>
      <p>
        You can stop using Transtrack at any time. We may suspend or end access for anyone who breaks these terms or puts
        others at risk. An organisation can ask us to delete its data when it leaves.
      </p>

      <h2>Changes to these terms</h2>
      <p>
        We may update these terms. We will change the date above and, for important changes, tell you in the app before
        they apply. Continuing to use Transtrack after that means you accept the new terms.
      </p>

      <h2>Governing law</h2>
      <p>These terms are governed by the laws of Kenya, and disputes are subject to the courts of Kenya.</p>

      <h2>Contact us</h2>
      <p>
        Questions about these terms: <a href={`mailto:${SUPPORT}`}>{SUPPORT}</a>.
      </p>
    </LegalPage>
  );
}
