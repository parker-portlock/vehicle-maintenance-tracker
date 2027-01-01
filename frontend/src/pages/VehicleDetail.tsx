import { useMemo, useRef, useState, type ChangeEvent } from "react";
import { useParams } from "react-router-dom";
import {
  ActionIcon, Badge, Button, Card, Checkbox, Group, Loader, Menu, Modal,
  NumberInput, Select, Stack, Table, Text, Textarea, TextInput, Title,
} from "@mantine/core";
import {
  IconCheck, IconChevronDown, IconChevronUp, IconDownload, IconEdit, IconFileSpreadsheet, IconFileText, IconPlus, IconTrash, IconUpload, IconX,
} from "@tabler/icons-react";
import { useForm } from "@mantine/form";
import { DatePickerInput } from "@mantine/dates";
import dayjs from "dayjs";
import {
  useCreateLog, useCreateTask, useDeleteLog, useParts, useTasks, useUpdateLog, useUpdateVehicle, useVehicle, useVehicleLogs, useDeleteVehiclePhoto, useUploadVehiclePhoto, useVehicleNextDue,
} from "../api/hooks";
import type { LogPartRef, MaintenanceLog, Part } from "../api/types";
import { NextDueCard } from "../components/MaintenanceDue";
import SpendChart from "../components/SpendChart";
import SortableTh from "../components/SortableTh";
import { sortRows, useTableSort } from "../hooks/useTableSort";
import { useMobileMode } from "../hooks/useMobileMode";
import { useUnits } from "../hooks/useUnits";
import { formatCapacity, formatDistance, toMiles, unitLabel, type CapacityType } from "../utils/units";
import { downloadCsv, downloadPdf, sanitizeFileName } from "../utils/exportLogs";

export default function VehicleDetail() {
  const { id } = useParams<{ id: string }>();
  const { data: vehicle, isLoading: vLoading } = useVehicle(id!);
  const { data: logs, isLoading: lLoading } = useVehicleLogs(id!);
  const { data: nextDue } = useVehicleNextDue(id!);
  const { data: tasks } = useTasks();
  const createLog = useCreateLog(id!);
  const updateLog = useUpdateLog(id!);
  const deleteLog = useDeleteLog(id!);
  const createTask = useCreateTask();
  const { data: parts } = useParts();
  // Mobile-friendly view (the app-shell toggle, same localStorage key as
  // App.tsx). In mobile view the photo action buttons are icon-only.
  const { isMobile } = useMobileMode();

  // --- Profile pane (edit/save in place) and photo pane -------------------
  const [editingProfile, setEditingProfile] = useState(false);
  const updateVehicle = useUpdateVehicle();
  const uploadPhoto = useUploadVehiclePhoto(id!);
  const deletePhoto = useDeleteVehiclePhoto(id!);
  const photoFileRef = useRef<HTMLInputElement>(null);

  const profileForm = useForm({
    initialValues: {
      year: 1900, make: "", model: "", trim: "",
      purchase_date: null as Date | null, vin: "", paint_code: "",
    },
    validate: {
      make: (value) => (value.trim() ? null : "Make is required"),
      model: (value) => (value.trim() ? null : "Model is required"),
    },
  });

  const startEditProfile = () => {
    profileForm.setValues({
      year: vehicle!.year,
      make: vehicle!.make,
      model: vehicle!.model,
      trim: vehicle!.trim ?? "",
      purchase_date: vehicle!.purchase_date
        ? dayjs(vehicle!.purchase_date).toDate()
        : null,
      vin: vehicle!.vin ?? "",
      paint_code: vehicle!.paint_code ?? "",
    });
    setEditingProfile(true);
  };

  const saveProfile = profileForm.onSubmit(async (values) => {
    await updateVehicle.mutateAsync({
      id: vehicle!.id,
      year: values.year,
      make: values.make.trim(),
      model: values.model.trim(),
      // Explicit null clears the field on the backend
      trim: values.trim.trim() || null,
      purchase_date: values.purchase_date
        ? dayjs(values.purchase_date).format("YYYY-MM-DD")
        : null,
      vin: values.vin.trim() || null,
      paint_code: values.paint_code.trim() || null,
    });
    setEditingProfile(false);
  });

  const handlePhotoFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      alert("Only JPEG, PNG, or WebP images can be uploaded.");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      alert("The photo exceeds the 10 MB size limit.");
      return;
    }
    try {
      await uploadPhoto.mutateAsync(file);
    } catch (err) {
      alert(err instanceof Error ? err.message : "The photo upload failed. Try again.");
    }
  };

  // ------------------------------------------------------------------------
  // Column sorting for the log table (click a header to toggle)
  const { sort, toggleSort } = useTableSort();
  const { units } = useUnits();
  const [opened, setOpened] = useState(false);
  const [editingLog, setEditingLog] = useState<MaintenanceLog | null>(null);

  // Mobile view: log cards start collapsed to Date + Task; the chevron in
  // the actions row expands an entry to reveal the remaining fields.
  const [expandedLogs, setExpandedLogs] = useState<ReadonlySet<string>>(new Set());
  const toggleExpandedLog = (id: string) =>
    setExpandedLogs((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // Inventory parts used in this log (managed outside the Mantine form)
  const [selectedParts, setSelectedParts] = useState<LogPartRef[]>([]);
  // The part currently being picked + its quantity in the "add" row
  const [partToAdd, setPartToAdd] = useState<string | null>(null);
  const [partQty, setPartQty] = useState<number>(1);

  // All task names on a log, comma-separated (used in the table, export,
  // and the delete confirmation)
  const taskNames = (log: MaintenanceLog): string =>
    log.tasks.map((t) => t.name).join(", ");

  const partById = new Map<string, Part>((parts ?? []).map((p) => [p.id, p]));
  // Append a part's capacity in the current unit (e.g. " 1L"), or "" when the
  // part has no capacity/unit set.
  const capacitySuffix = (part?: Part): string =>
    part && part.capacity != null && part.capacity_unit
      ? " " + formatCapacity(part.capacity, part.capacity_unit as CapacityType, units)
      : "";
  const partOptions = (parts ?? []).map((p) => ({
    value: p.id,
    // Zero-stock parts are grayed out, marked unavailable, and not selectable
    label: `${p.brand} ${p.name}${p.quantity === 0 ? " (Not Available)" : ""}`,
    disabled: p.quantity === 0,
  }));

  const form = useForm({
    initialValues: {
      task_ids: [] as string[], mileage: 0, performed_on: null as Date | null,
      cost: "", labor_cost: "", notes: "",
    },
    validate: {
      task_ids: (value) => (value.length ? null : "Select at least one task"),
      performed_on: (value) => (value == null ? "Select the date performed" : null),
    },
  });

  const taskOptions = useMemo(
    () => (tasks ?? []).map((t) => ({ value: t.id, label: t.name })),
    [tasks]
  );

  // A log's inventory parts cost: each used part's inventory cost × quantity.
  // Parts with a null cost count as 0; a null quantity counts as 1.
  const partsCostForLog = (log: MaintenanceLog): number =>
    (log.parts_used ?? []).reduce((sum, lp) => {
      const part = partById.get(lp.id);
      return sum + (part?.cost ?? 0) * (lp.quantity ?? 1);
    }, 0);

  // Total parts cost for a log: inventory parts cost + additional parts cost (log.cost)
  const logPartsTotal = (log: MaintenanceLog): number =>
    partsCostForLog(log) + (log.cost ? Number(log.cost) : 0);

  // Sort value for each log table column (null sorts last)
  const logSortValue = (log: MaintenanceLog, key: string | null): string | number | null => {
    switch (key) {
      case "date":
        return log.performed_on;
      case "task":
        return taskNames(log);
      case "mileage":
        return log.mileage;
      case "partsCost":
        return logPartsTotal(log);
      case "laborCost":
        return log.labor_cost != null ? Number(log.labor_cost) : null;
      default:
        return null;
    }
  };

  const displayedLogs = useMemo(
    () => sortRows(logs ?? [], sort, (log) => logSortValue(log, sort.key)),
    [logs, sort]
  );

  const th = (label: string, sortKey: string) => (
    <SortableTh label={label} sortKey={sortKey} activeKey={sort.key} direction={sort.direction} onSort={toggleSort} />
  );


  // Live parts cost shown in the form while parts are being selected
  const formPartsCost = selectedParts.reduce((sum, lp) => {
    const part = partById.get(lp.id);
    return sum + (part?.cost ?? 0) * (lp.quantity ?? 1);
  }, 0);

  // "Parts Spent" includes both the inventory parts cost and the additional parts cost
  const partsSpend = useMemo(
    () => (logs ?? []).reduce((sum, l) => sum + logPartsTotal(l), 0),
    [logs, parts]
  );
  const laborSpend = useMemo(
    () => (logs ?? []).reduce((sum, l) => sum + (l.labor_cost ? Number(l.labor_cost) : 0), 0),
    [logs]
  );
  const totalSpend = useMemo(() => partsSpend + laborSpend, [partsSpend, laborSpend]);

  const latestMileage = useMemo(() => {
    const sorted = [...(logs ?? [])].sort((a, b) => b.mileage - a.mileage);
    return sorted[0]?.mileage;
  }, [logs]);

  const addPart = () => {
    if (!partToAdd) return;
    const qty = partQty ?? 1;
    setSelectedParts((prev) => {
      const existing = prev.find((p) => p.id === partToAdd);
      if (existing) {
        return prev.map((p) => (p.id === partToAdd ? { ...p, quantity: qty } : p));
      }
      return [...prev, { id: partToAdd, quantity: qty }];
    });
    setPartToAdd(null);
    setPartQty(1);
  };

  const removePart = (id: string) =>
    setSelectedParts((prev) => prev.filter((p) => p.id !== id));

  const updateQty = (id: string, qty: number | string | undefined) =>
    setSelectedParts((prev) =>
      prev.map((p) =>
        p.id === id ? { ...p, quantity: qty === undefined ? null : Number(qty) } : p
      )
    );

  const resetParts = () => {
    setSelectedParts([]);
    setPartToAdd(null);
    setPartQty(1);
  };

  const openCreate = () => {
    setEditingLog(null);
    form.reset();
    resetParts();
    setOpened(true);
  };

  const openEdit = (log: MaintenanceLog) => {
    setEditingLog(log);
    form.setValues({
      task_ids: log.tasks.map((t) => t.id),
      // Show the mileage reading in the user's current unit (stored as miles)
      mileage: formatDistance(log.mileage, units) ?? log.mileage,
      performed_on: dayjs(log.performed_on).toDate(),
      cost: log.cost != null ? String(log.cost) : "",
      labor_cost: log.labor_cost != null ? String(log.labor_cost) : "",
      notes: log.notes ?? "",
    });
    setSelectedParts(
      (log.parts_used ?? []).map((p) => ({ id: p.id, quantity: p.quantity }))
    );
    setPartToAdd(null);
    setPartQty(1);
    setOpened(true);
  };

  const handleDeleteLog = (log: MaintenanceLog) => {
    if (
      confirm(
        `Delete this "${taskNames(log)}" log?\n\nParts used in this log will be returned to inventory.`
      )
    ) {
      deleteLog.mutate(log.id);
    }
  };

  const submit = form.onSubmit(async (values) => {
    if (!values.performed_on) return;
    // DatePickerInput stores a plain JS Date in the form; dayjs() normalizes Date/Dayjs/string
    const performedOn = dayjs(values.performed_on).format("YYYY-MM-DD");
    if (!values.task_ids.length) {
      alert("Select at least one task before submitting");
      return;
    }
    // "new:<name>" entries are create-new-task options: create the task
    // first, then use its id in the log payload
    const taskIds: string[] = [];
    for (const value of values.task_ids) {
      if (value.startsWith("new:")) {
        const name = value.slice(4);
        const task = await createTask.mutateAsync({ name });
        taskIds.push(task.id);
      } else {
        taskIds.push(value);
      }
    }

    if (editingLog) {
      await updateLog.mutateAsync({
        logId: editingLog.id,
        task_ids: taskIds,
        // Convert the mileage reading back to miles (the stored unit)
        mileage: Math.round(toMiles(values.mileage, units)),
        performed_on: performedOn,
        // Send explicit null for cleared fields: a key omitted from the body
        // leaves the existing value unchanged on the backend
        cost: values.cost ? Number(values.cost) : null,
        labor_cost: values.labor_cost ? Number(values.labor_cost) : null,
        notes: values.notes || null,
        // Always send parts in edit mode so removals are applied to the log
        parts_used: selectedParts,
      });
    } else {
      await createLog.mutateAsync({
        task_ids: taskIds,
        mileage: Math.round(toMiles(values.mileage, units)),
        performed_on: performedOn,
        cost: values.cost ? Number(values.cost) : undefined,
        labor_cost: values.labor_cost ? Number(values.labor_cost) : undefined,
        notes: values.notes || undefined,
        parts_used: selectedParts.length ? selectedParts : null,
      });
    }
    
    setEditingLog(null);
    form.reset();
    resetParts();
    setOpened(false);
  });

  if (vLoading || lLoading) return <Loader />;
  if (!vehicle) return <Text>Vehicle not found</Text>;

  // Profile pane display rows (shown in "profile" mode, next to Edit)
  const profileRows: [string, string | null][] = [
    ["Year", String(vehicle.year)],
    ["Make", vehicle.make],
    ["Model", vehicle.model],
    ["Trim", vehicle.trim],
    ["Date Purchased", vehicle.purchase_date],
    ["VIN", vehicle.vin],
    ["Paint Code", vehicle.paint_code],
  ];

  // --- Export the maintenance table (CSV or PDF) ------------------------
  // The rows mirror the on-screen log table, in the current sort order.
  // The Spending Trends chart is a separate view and is not exported.
  const exportHeaders = [
    "Date", "Task", unitLabel(units), "Parts Cost", "Labor Cost", "Parts Used", "Notes",
  ];

  const logRowForExport = (log: MaintenanceLog): string[] => [
    log.performed_on,
    taskNames(log),
    formatDistance(log.mileage, units)?.toLocaleString() ?? "",
    logPartsTotal(log) > 0 ? `$${logPartsTotal(log).toFixed(2)}` : "—",
    log.labor_cost != null ? `$${Number(log.labor_cost).toFixed(2)}` : "—",
    log.parts_used?.length
      ? log.parts_used
          .map((p) => {
            const part = partById.get(p.id);
            return `${p.brand} ${p.name}${capacitySuffix(part)} ×${p.quantity ?? 1}`;
          })
          .join("; ")
      : "—",
    log.notes ?? "",
  ];

  const exportFileName = sanitizeFileName(
    `${vehicle.year} ${vehicle.make} ${vehicle.model} - Maintenance Logs`
  );

  const handleExport = (format: "csv" | "pdf") => {
    const rows = displayedLogs.map(logRowForExport);
    if (format === "csv") {
      downloadCsv(`${exportFileName}.csv`, exportHeaders, rows);
    } else {
      downloadPdf(
        `${exportFileName}.pdf`,
        `${vehicle.year} ${vehicle.make} ${vehicle.model} - Maintenance Logs`,
        exportHeaders,
        rows
      ).catch(() => alert("The PDF export failed. Try again or use the CSV export."));
    }
  };
  // -----------------------------------------------------------------------

  return (
    // vmt-vehicle-detail: scope for page-specific mobile rules in mobile.css
    <Stack gap="lg" className="vmt-vehicle-detail">
      <Group justify="space-between">
        <div>
          <Title order={2}>
            {vehicle.year} {vehicle.make} {vehicle.model}
          </Title>
          <Group mt="xs">
            <Badge variant="light">{vehicle.type}</Badge>
            {latestMileage !== undefined && (
              <Badge variant="outline" color="grape">
                {formatDistance(latestMileage, units)?.toLocaleString()} {unitLabel(units).toLowerCase()}
              </Badge>
            )}
            <Badge variant="outline" color="teal">Total Spent: ${totalSpend.toFixed(2)}</Badge>
            <Badge variant="outline" color="blue">Parts Spent: ${partsSpend.toFixed(2)}</Badge>
            <Badge variant="outline" color="violet">Labor Spent: ${laborSpend.toFixed(2)}</Badge>
          </Group>
        </div>
        <Group>
          <Menu shadow="md" width={190}>
            <Menu.Target>
              <Button variant="light" leftSection={<IconDownload size={16} />}>Export</Button>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item
                leftSection={<IconFileSpreadsheet size={16} />}
                onClick={() => handleExport("csv")}
                disabled={!logs?.length}
              >
                Export as CSV
              </Menu.Item>
              <Menu.Item
                leftSection={<IconFileText size={16} />}
                onClick={() => handleExport("pdf")}
                disabled={!logs?.length}
              >
                Export as PDF
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
          <Button onClick={() => openCreate()}>+ Log Maintenance</Button>
        </Group>
      </Group>

      {/* Profile info (left) and vehicle photo (right), above the log table.
          The panes wrap when the column is narrow (mobile-friendly view,
          small screens). */}
      <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 300px", minWidth: 0 }}>
          <Card withBorder>
            <Stack gap="sm">
              <Group justify="space-between">
                <Text fw={600}>Profile</Text>
                {editingProfile ? (
                  <Group gap="xs">
                    <Button
                      size="xs"
                      variant="light"
                      onClick={() => setEditingProfile(false)}
                      disabled={updateVehicle.isPending}
                    >
                      Cancel
                    </Button>
                    <Button
                      size="xs"
                      type="submit"
                      form="vehicle-profile-form"
                      loading={updateVehicle.isPending}
                      leftSection={<IconCheck size={14} />}
                    >
                      Save
                    </Button>
                  </Group>
                ) : (
                  <Button
                    size="xs"
                    variant="light"
                    leftSection={<IconEdit size={14} />}
                    onClick={startEditProfile}
                  >
                    Edit
                  </Button>
                )}
              </Group>
              {editingProfile ? (
                <form id="vehicle-profile-form" onSubmit={saveProfile}>
                  <Stack gap="sm">
                    <Group grow>
                      <NumberInput
                        label="Year"
                        min={1886}
                        max={2100}
                        {...profileForm.getInputProps("year")}
                      />
                      <TextInput label="Make" required {...profileForm.getInputProps("make")} />
                    </Group>
                    <Group grow>
                      <TextInput label="Model" required {...profileForm.getInputProps("model")} />
                      <TextInput label="Trim" {...profileForm.getInputProps("trim")} />
                    </Group>
                    <DatePickerInput
                      label="Date Purchased"
                      clearable
                      valueFormat="YYYY-MM-DD"
                      placeholder="YYYY-MM-DD"
                      {...profileForm.getInputProps("purchase_date")}
                    />
                    <Group grow>
                      <TextInput label="VIN" {...profileForm.getInputProps("vin")} />
                      <TextInput label="Paint Code" {...profileForm.getInputProps("paint_code")} />
                    </Group>
                  </Stack>
                </form>
              ) : (
                <Stack gap={8}>
                  {profileRows.map(([label, value]) => (
                    <Group key={label} justify="space-between" wrap="nowrap">
                      <Text size="sm" c="dimmed">{label}</Text>
                      <Text size="sm" fw={500}>{value || "—"}</Text>
                    </Group>
                  ))}
                </Stack>
              )}
            </Stack>
          </Card>
        </div>
        <div style={{ flex: "1 1 300px", minWidth: 0 }}>
          <Card withBorder>
            <Stack gap="sm">
              <Group justify="space-between">
                <Text fw={600}>Photo</Text>
                <Group gap="xs">
                  {vehicle.has_photo && (
                    <Button
                      size="xs"
                      variant="subtle"
                      color="red"
                      leftSection={<IconTrash size={14} />}
                      aria-label="Remove photo"
                      title="Remove photo"
                      onClick={() => {
                        if (confirm("Remove the vehicle photo?")) {
                          deletePhoto.mutate();
                        }
                      }}
                    >
                      {/* Mobile view: icon only (no text label); the action
                          stays reachable via aria-label/title */}
                      {isMobile ? null : "Remove"}
                    </Button>
                  )}
                  <Button
                    size="xs"
                    variant="light"
                    loading={uploadPhoto.isPending}
                    leftSection={<IconUpload size={14} />}
                    aria-label={vehicle.has_photo ? "Replace photo" : "Upload photo"}
                    title={vehicle.has_photo ? "Replace photo" : "Upload photo"}
                    onClick={() => photoFileRef.current?.click()}
                  >
                    {isMobile ? null : vehicle.has_photo ? "Replace Photo" : "Upload Photo"}
                  </Button>
                </Group>
              </Group>
              {vehicle.has_photo ? (
                <img
                  // photo_updated_at busts the cache so a replaced photo
                  // renders immediately (the backend also sends no-store)
                  src={`/api/v1/vehicles/${vehicle.id}/photo?t=${encodeURIComponent(vehicle.photo_updated_at ?? "")}`}
                  alt={`${vehicle.year} ${vehicle.make} ${vehicle.model}`}
                  style={{
                    display: "block",
                    width: "100%",
                    maxHeight: 280,
                    objectFit: "contain",
                    margin: "0 auto",
                  }}
                />
              ) : (
                <Text size="sm" c="dimmed" ta="center" py="md">
                  No photo uploaded yet
                </Text>
              )}
              <input
                ref={photoFileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                style={{ display: "none" }}
                onChange={handlePhotoFile}
              />
            </Stack>
          </Card>
        </div>
      </div>

      {/* Next maintenance due, below the profile and photo panes */}
      {nextDue && <NextDueCard data={nextDue} />}

      <Card withBorder padding={0}>
        <Table>
          <Table.Thead>
            <Table.Tr>
              {th("Date", "date")}{th("Task", "task")}{th(unitLabel(units), "mileage")}
              {th("Parts Cost", "partsCost")}{th("Labor Cost", "laborCost")}
              <Table.Th>Parts Used</Table.Th><Table.Th>Notes</Table.Th><Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {displayedLogs.map((log) => (
              <Table.Tr
                key={log.id}
                // Collapsed state is only rendered in mobile view (see
                // .vmt-log-collapsed rules in mobile.css)
                className={
                  isMobile && !expandedLogs.has(log.id) ? "vmt-log-collapsed" : undefined
                }
              >
                <Table.Td data-label="Date">{log.performed_on}</Table.Td>
                <Table.Td data-label="Task">{taskNames(log)}</Table.Td>
                <Table.Td data-label={unitLabel(units)}>{formatDistance(log.mileage, units)?.toLocaleString()}</Table.Td>
                <Table.Td data-label="Parts Cost">{logPartsTotal(log) > 0 ? `$${logPartsTotal(log).toFixed(2)}` : "—"}</Table.Td>
                <Table.Td data-label="Labor Cost">{log.labor_cost ? `$${Number(log.labor_cost).toFixed(2)}` : "—"}</Table.Td>
                <Table.Td data-label="Parts Used">
                  {log.parts_used?.length
                    ? log.parts_used.map((p) => {
                        const part = partById.get(p.id);
                        return (
                          <span key={p.id} style={{ display: "block" }}>
                            {`${p.brand} ${p.name}${capacitySuffix(part)} ×${p.quantity ?? 1}`}
                          </span>
                        );
                      })
                    : "—"}
                </Table.Td>
                <Table.Td data-label="Notes">{log.notes}</Table.Td>
                <Table.Td data-label="">
                  <Group justify={isMobile ? "space-between" : "flex-end"}>
                    {isMobile && (
                      // Expand/collapse control: mobile view only
                      <ActionIcon
                        variant="subtle"
                        title={expandedLogs.has(log.id) ? "Collapse" : "Expand"}
                        aria-label={
                          expandedLogs.has(log.id) ? "Collapse log details" : "Expand log details"
                        }
                        aria-expanded={expandedLogs.has(log.id)}
                        onClick={() => toggleExpandedLog(log.id)}
                      >
                        {expandedLogs.has(log.id) ? (
                          <IconChevronUp size={16} />
                        ) : (
                          <IconChevronDown size={16} />
                        )}
                      </ActionIcon>
                    )}
                    <Group gap="xs">
                      <ActionIcon
                        variant="light"
                        color="blue"
                        onClick={() => openEdit(log)}
                        aria-label={`Edit ${taskNames(log)} log`}
                      >
                        <IconEdit size={16} />
                      </ActionIcon>
                      <ActionIcon
                        variant="light"
                        color="red"
                        onClick={() => handleDeleteLog(log)}
                        aria-label={`Delete ${taskNames(log)} log`}
                      >
                        <IconTrash size={16} />
                      </ActionIcon>
                    </Group>
                  </Group>
                </Table.Td>
              </Table.Tr>
            ))}
            {!logs?.length && (
              <Table.Tr><Table.Td colSpan={8}><Text c="dimmed">No maintenance logged yet</Text></Table.Td></Table.Tr>
            )}
          </Table.Tbody>
        </Table>
      </Card>

      <SpendChart logs={logs ?? []} getPartsCost={partsCostForLog} />

      <Modal
        opened={opened}
        onClose={() => {
          setOpened(false);
          setEditingLog(null);
          form.reset();
          resetParts();
        }}
        title={editingLog ? "Edit Maintenance Log" : "Log Maintenance"}
        size="lg"
      >
        <form onSubmit={submit}>
          <Stack gap="sm">
            {/* Checkbox list: selecting one task then another adds to the list
                (a multi-select dropped selections on the second pick) */}
            <Stack gap="xs">
              <Text fw={600}>Tasks *</Text>
              <Stack gap={4} style={{ maxHeight: 220, overflowY: "auto" }}>
                {[
                  ...taskOptions,
                  ...["Oil Change", "Tire Rotation", "Chain Lube", "Brake Service"]
                    .filter((n) => !tasks?.some((t) => t.name === n))
                    .map((n) => ({ value: `new:${n}`, label: `+ New: ${n}` })),
                ].map((option) => {
                  const checked = form.values.task_ids.includes(option.value);
                  return (
                    <Checkbox
                      key={option.value}
                      label={option.label}
                      checked={checked}
                      onChange={() =>
                        form.setValues({
                          ...form.values,
                          task_ids: checked
                            ? form.values.task_ids.filter((v) => v !== option.value)
                            : [...form.values.task_ids, option.value],
                        })
                      }
                    />
                  );
                })}
              </Stack>
            </Stack>
            <NumberInput required label={`Mileage (${unitLabel(units)})`} min={0} {...form.getInputProps("mileage")} />
            <DatePickerInput
              withAsterisk
              clearable
              label="Performed On"
              placeholder="YYYY-MM-DD"
              valueFormat="YYYY-MM-DD"
              {...form.getInputProps("performed_on")}
            />
            <NumberInput label="Additional Parts Cost ($)" min={0} decimalScale={2} {...form.getInputProps("cost")} />
            <NumberInput label="Labor Cost ($)" min={0} decimalScale={2} {...form.getInputProps("labor_cost")} />
            <Textarea label="Notes" autosize minRows={2} {...form.getInputProps("notes")} />
            {/* Inventory Used */}
            <Stack gap="xs" mt="xs">
              <Text fw={600}>Inventory Used</Text>
              <Text size="sm" c="dimmed">
                Add the inventory parts used in this maintenance, with an exact quantity for each.
                Their cost is calculated from the inventory (a part with no cost set counts as $0).
              </Text>

              {selectedParts.length > 0 && (
                <Stack gap={6} my="xs">
                  {selectedParts.map((p) => {
                    const part = partById.get(p.id);
                    return (
                      <Group key={p.id} gap="xs">
                        <Group gap="sm" grow>
                          <Text size="sm" lineClamp={1}>
                            {part ? `${part.brand} ${part.name}${capacitySuffix(part)}` : p.id}
                          </Text>
                        </Group>
                        <NumberInput
                          w={110}
                          label="Qty"
                          min={0}
                          value={p.quantity ?? undefined}
                          onChange={(v) => updateQty(p.id, v)}
                        />
                        <ActionIcon
                          variant="light"
                          color="red"
                          onClick={() => removePart(p.id)}
                          aria-label={`Remove ${part ? part.name : "part"}`}
                        >
                          <IconX size={16} />
                        </ActionIcon>
                      </Group>
                    );
                  })}
                </Stack>
              )}

              {selectedParts.length > 0 && (
                <Text size="sm" fw={600} mt={4}>
                  Parts Cost (from inventory): ${formPartsCost.toFixed(2)}
                </Text>
              )}

              <Select
                searchable
                clearable
                label="Select a part"
                placeholder={
                  parts?.length ? "Choose from inventory" : "No inventory parts yet"
                }
                data={partOptions}
                value={partToAdd}
                onChange={(v) => setPartToAdd(v)}
                nothingFoundMessage="No parts found"
              />
              <Group gap="xs">
                <NumberInput
                  w={100}
                  label="Qty"
                  min={0}
                  value={partQty}
                  onChange={(v) => setPartQty(v === undefined ? 1 : Number(v))}
                />
                <Button
                  type="button"
                  variant="light"
                  leftSection={<IconPlus size={14} />}
                  onClick={addPart}
                  disabled={!partToAdd}
                  mt={22}
                >
                  Add
                </Button>
              </Group>
            </Stack>

            <Button type="submit" loading={createLog.isPending || updateLog.isPending}>{editingLog ? "Save Changes" : "Save"}</Button>
          </Stack>
        </form>
      </Modal>
    </Stack>
  );
}