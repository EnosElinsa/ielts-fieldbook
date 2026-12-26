import '../../../styles/report-charts.css';

function CountBar({ year, count, maximum }: { year: number; count: number; maximum: number }) {
  return (
    <div className="wl-count-bar">
      <span>{year}</span>
      <span aria-hidden="true"><i style={{ width: `${100 * count / maximum}%` }} /></span>
      <b>{count}</b>
    </div>
  );
}

const courses = [
  { name: 'Art', first: 160, last: 180 },
  { name: 'Drama', first: 120, last: 80 },
  { name: 'Music', first: 80, last: 100 },
  { name: 'Dance', first: 60, last: 150 },
  { name: 'Film', first: 40, last: 60 },
];

export function EnrolmentChart() {
  return (
    <figure className="wl-graph">
      <figcaption>Evening course enrolments</figcaption>
      <dl className="wl-course-bars">
        {courses.map(course => (
          <div key={course.name}>
            <dt>{course.name}</dt>
            <dd>
              <CountBar year={2014} count={course.first} maximum={180} />
              <CountBar year={2024} count={course.last} maximum={180} />
            </dd>
          </div>
        ))}
      </dl>
    </figure>
  );
}

const waste = [
  { name: 'Landfill', actual: 50, forecast: 15, colour: 'var(--blue-ink)' },
  { name: 'Recycling', actual: 25, forecast: 45, colour: 'var(--teal)' },
  { name: 'Composting', actual: 10, forecast: 25, colour: 'var(--gold)' },
  { name: 'Incineration', actual: 15, forecast: 15, colour: 'var(--red)' },
];

function WastePie({ year, period }: { year: string; period: 'actual' | 'forecast' }) {
  const shares = waste.map(item => item[period]);
  return (
    <div>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        {waste.map(({ colour }, i) => {
          const start = shares.slice(0, i).reduce((a, b) => a + b, 0);
          const angle = (start + shares[i] / 2) * Math.PI / 50;
          return (
            <g key={colour}>
              <circle cx="50" cy="50" r="25" fill="none" stroke={colour} strokeWidth="50"
                pathLength="100" strokeDasharray={`${shares[i]} 100`} transform={`rotate(${start * 3.6 - 90} 50 50)`} />
              <text x={50 + 32 * Math.sin(angle)} y={50 - 32 * Math.cos(angle)}
                fill="var(--sheet)" textAnchor="middle" dominantBaseline="central" fontSize="9.5" fontWeight="700">
                {shares[i]}%
              </text>
            </g>
          );
        })}
      </svg>
      {year}
    </div>
  );
}

export function WasteCharts() {
  return (
    <figure className="wl-graph">
      <figcaption>Share of household waste by treatment method</figcaption>
      <div className="wl-waste-pies" aria-hidden="true">
        <WastePie year="2020" period="actual" />
        <WastePie year="2040 forecast" period="forecast" />
      </div>
      <table aria-label="Percentage of household waste by treatment method">
        <thead><tr><th scope="col">Method</th><th scope="col">2020</th><th scope="col">2040 forecast</th></tr></thead>
        <tbody>{waste.map(({ name, colour, actual, forecast }) => (
          <tr key={name}>
            <th scope="row"><span className="wl-waste-key" style={{ backgroundColor: colour }} />{name}</th>
            <td>{actual}%</td><td>{forecast}%</td>
          </tr>
        ))}</tbody>
      </table>
    </figure>
  );
}

export function MuseumTable() {
  return (
    <figure className="wl-graph">
      <figcaption>City museums in 2023</figcaption>
      <table className="wl-museums" aria-label="Annual visits, average visit length and adult admission price in 2023">
        <thead>
          <tr>
            <th scope="col">Museum</th><th scope="col">Visits<br />(thousands)</th>
            <th scope="col">Average visit<br />(min)</th><th scope="col">Adult entry<br />(£)</th>
          </tr>
        </thead>
        <tbody>
          <tr><th scope="row">History</th><td>800</td><td>90</td><td>0</td></tr>
          <tr><th scope="row">Science</th><td>600</td><td>150</td><td>8</td></tr>
          <tr><th scope="row">Art</th><td>400</td><td>75</td><td>0</td></tr>
          <tr><th scope="row">Maritime</th><td>200</td><td>120</td><td>12</td></tr>
          <tr><th scope="row">Design</th><td>100</td><td>45</td><td>6</td></tr>
        </tbody>
      </table>
    </figure>
  );
}

export function BicycleCharts() {
  return (
    <>
      <figure className="wl-graph">
        <figcaption>Bicycles produced per year (thousands)</figcaption>
        <div className="wl-output-bars">
          {[40, 60, 50, 80, 100].map((count, i) => (
            <CountBar key={i} year={2016 + i * 2} count={count} maximum={100} />
          ))}
        </div>
      </figure>
      <figure className="wl-graph">
        <figcaption>Share of production in 2024</figcaption>
        <table aria-label="Breakdown of 2024 bicycle production">
          <thead><tr><th scope="col">Model</th><th scope="col">Share</th></tr></thead>
          <tbody>
            <tr><th scope="row">City</th><td>55%</td></tr>
            <tr><th scope="row">Mountain</th><td>25%</td></tr>
            <tr><th scope="row">Road</th><td>15%</td></tr>
            <tr><th scope="row">Folding</th><td>5%</td></tr>
          </tbody>
        </table>
      </figure>
    </>
  );
}
