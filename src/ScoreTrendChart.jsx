import React from "react";
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
} from "recharts";
import { CHART_THEME } from "./theme.js";

/* Loaded lazily: recharts is ~350KB and only the score statistics need it,
   so it must not block the first screen. */
export default function ScoreTrendChart({ chartData, focusName }) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <LineChart data={chartData} margin={{ top: 5, right: 12, left: -18, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke={CHART_THEME.grid} />
        <XAxis dataKey="name" tick={{ fontSize: 11, fill: CHART_THEME.tick }} tickLine={false} axisLine={{ stroke: CHART_THEME.axis }} />
        <YAxis tick={{ fontSize: 11, fill: CHART_THEME.tick }} tickLine={false} axisLine={{ stroke: CHART_THEME.axis }} />
        <Tooltip />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Line type="monotone" dataKey="班平均" stroke={CHART_THEME.average} strokeDasharray="5 4" strokeWidth={1.5} connectNulls dot={false} />
        {focusName && (
          <Line type="monotone" dataKey={focusName} stroke={CHART_THEME.line} strokeWidth={2.5} connectNulls dot={{ r: 4, fill: CHART_THEME.line, stroke: "#FFFFFF", strokeWidth: 1.5 }} />
        )}
      </LineChart>
    </ResponsiveContainer>
  );
}
