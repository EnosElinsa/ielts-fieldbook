const years = [2010, 2013, 2016, 2019, 2022];
const methods = [
  { name: 'Car', values: [55, 49, 40, 30, 25], colour: 'var(--blue-ink)' },
  { name: 'Bus', values: [20, 26, 35, 40, 45], colour: 'var(--teal)' },
  { name: 'Walking', values: [18, 18, 18, 18, 18], colour: 'var(--red)' },
  { name: 'Cycling', values: [7, 7, 7, 12, 12], colour: 'var(--gold)' },
];
const x = (index: number) => 38 + index * 78;
const y = (value: number) => 238 - value * 3.5;

export function CommuteGraph() {
  return (
    <figure className="wl-graph">
      <figcaption>Share of commuters (%)</figcaption>
      <svg viewBox="0 0 424 276" role="img" aria-label="Line graph of commuting in Brookfield. Exact values are available in the data table below.">
        {[0, 10, 20, 30, 40, 50, 60].map(tick => (
          <g key={tick}>
            <line x1="38" x2="350" y1={y(tick)} y2={y(tick)} stroke="var(--rule)" />
            <text x="26" y={y(tick) + 5} textAnchor="end" fill="var(--muted)">{tick}</text>
          </g>
        ))}
        {years.map((year, i) => (
          <text key={year} x={x(i)} y="264" textAnchor="middle" fill="var(--muted)">{year}</text>
        ))}
        {methods.map(({ name, values, colour }) => (
          <g key={name} fill={colour}>
            <polyline points={values.map((value, i) => `${x(i)},${y(value)}`).join(' ')} fill="none" stroke={colour} strokeWidth="3" />
            {values.map((value, i) => (
              <circle key={years[i]} cx={x(i)} cy={y(value)} r="4.4" stroke="var(--sheet)" strokeWidth="1.6">
                <title>{name} · {years[i]} · {value}%</title>
              </circle>
            ))}
            <text x="362" y={y(values[years.length - 1]) + 5} fontWeight="700">{name}</text>
          </g>
        ))}
      </svg>
      <details>
        <summary>View data table</summary>
        <table aria-label="Share of commuters by travel method">
          <thead><tr><th scope="col">Year</th>{methods.map(({ name }) => <th key={name} scope="col">{name}</th>)}</tr></thead>
          <tbody>{years.map((year, i) => (
            <tr key={year}><th scope="row">{year}</th>{methods.map(({ name, values }) => <td key={name}>{values[i]}%</td>)}</tr>
          ))}</tbody>
        </table>
      </details>
    </figure>
  );
}
