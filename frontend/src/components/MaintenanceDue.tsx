import { Badge, Card, Group, Stack, Table, Text, Title } from "@mantine/core";
import { Link } from "react-router-dom";
import dayjs from "dayjs";
import type { VehicleNextDue } from "../api/types";
import { useUnits } from "../hooks/useUnits";
import { formatDistance, unitLabel, type Units } from "../utils/units";

const formatDate = (iso: string) => dayjs(iso).format("MMM D, YYYY");

/** Short distance text in the current unit (e.g. "5,000 mi" / "8,047 km"). */
function mileageText(miles: number | null | undefined, units: Units): string | null {
  const value = formatDistance(miles, units);
  if (value == null) return null;
  return `${value.toLocaleString()} ${units === "metric" ? "km" : "mi"}`;
}

/**
 * Overdue badge text with the amount over: "Overdue by 12 days" (date-based)
 * or "Overdue by 500 mi/km" (mileage-based); falls back to "Overdue".
 */
function overdueLabel(
  due: { date: string | null; mileage: number | null; current: number | null },
  units: Units
): string {
  if (due.date != null) {
    const daysOver = dayjs().startOf("day").diff(dayjs(due.date).startOf("day"), "day");
    if (daysOver > 0) return `Overdue by ${daysOver} ${daysOver === 1 ? "day" : "days"}`;
  }
  if (due.mileage != null && due.current != null && due.current > due.mileage) {
    const text = mileageText(due.current - due.mileage, units);
    if (text != null) return `Overdue by ${text}`;
  }
  return "Overdue";
}

/** Header badge for a vehicle's next-due state. */
function statusBadge(vehicle: VehicleNextDue): { color: string; label: string } {
  if (vehicle.overdue) return { color: "red", label: "Overdue" };
  if (vehicle.days_until_due != null && vehicle.days_until_due <= 30)
    return { color: "orange", label: "Due soon" };
  return { color: "green", label: "Scheduled" };
}

/**
 * Next-due widget for one vehicle (vehicle info page).
 *
 * "Next Maintenance Due" is just the widget title; below it sits the
 * per-task breakdown table (last performed, next due date, next due
 * mileage, status — overdue badges show the amount over, e.g.
 * "Overdue by 12 days" or "Overdue by 500 mi").
 */
export function NextDueCard({ data }: { data: VehicleNextDue }) {
  const { units } = useUnits();

  return (
    <Card withBorder>
      <Stack gap="sm">
        <Title order={2}>Next Maintenance Due</Title>
        {data.tasks.length > 0 ? (
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Task</Table.Th>
                <Table.Th>Last Performed</Table.Th>
                <Table.Th>Next Due (date)</Table.Th>
                <Table.Th>Next Due ({unitLabel(units).toLowerCase()})</Table.Th>
                <Table.Th>Status</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.tasks.map((t) => (
                <Table.Tr key={t.task_id}>
                  <Table.Td data-label="Task">{t.task_name}</Table.Td>
                  <Table.Td data-label="Last Performed">
                    {t.last_performed_on ? formatDate(t.last_performed_on) : "—"}
                  </Table.Td>
                  <Table.Td data-label="Next Due (date)">
                    {t.next_due_date ? formatDate(t.next_due_date) : "—"}
                  </Table.Td>
                  <Table.Td data-label={`Next Due (${unitLabel(units).toLowerCase()})`}>
                    {mileageText(t.next_due_mileage, units) ?? "—"}
                  </Table.Td>
                  <Table.Td data-label="Status">
                    <Badge variant="light" color={t.overdue ? "red" : "green"}>
                      {t.overdue
                        ? overdueLabel(
                            {
                              date: t.next_due_date,
                              mileage: t.next_due_mileage,
                              current: data.current_mileage,
                            },
                            units
                          )
                        : "OK"}
                    </Badge>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        ) : (
          <Text size="sm" c="dimmed">
            No next due date. Set a mileage or month interval on a task and
            log it on this vehicle to start tracking.
          </Text>
        )}
      </Stack>
    </Card>
  );
}

/**
 * Garage-wide next-due widget (dashboard).
 *
 * One row per vehicle with its top due item (vehicle, task, due
 * date/mileage, status). ``vehicles`` comes from the backend, already
 * sorted earliest due date first (vehicles without a due date come last).
 */
export function GarageNextDue({ vehicles }: { vehicles: VehicleNextDue[] }) {
  const { units } = useUnits();
  const withDue = vehicles.filter(
    (v) => v.next_due_date != null || v.next_due_mileage != null
  );

  return (
    <Card withBorder>
      <Stack gap="sm">
        <Title order={2}>Next Maintenance Due</Title>
        {withDue.length > 0 ? (
          <Stack gap={4}>
            {withDue.map((v) => (
              <Group key={v.vehicle_id} justify="space-between">
                <Text size="sm">
                  <Text component={Link} to={`/vehicles/${v.vehicle_id}`} td="underline">
                    {v.vehicle_name}
                  </Text>
                  {" — "}
                  {v.next_due_task}
                </Text>
                <Group gap="xs">
                  <Text size="sm" c="dimmed">
                    {v.next_due_date
                      ? formatDate(v.next_due_date)
                      : mileageText(v.next_due_mileage, units)}
                  </Text>
                  <Badge variant="light" size="sm" color={statusBadge(v).color}>
                    {v.overdue
                      ? overdueLabel(
                          {
                            date: v.next_due_date,
                            mileage: v.next_due_mileage,
                            current: v.current_mileage,
                          },
                          units
                        )
                      : statusBadge(v).label}
                  </Badge>
                </Group>
              </Group>
            ))}
          </Stack>
        ) : (
          <Text size="sm" c="dimmed">
            No upcoming maintenance. Set a mileage or month interval on a task
            to start tracking due dates.
          </Text>
        )}
      </Stack>
    </Card>
  );
}
