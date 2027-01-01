import { useState } from "react";
import {
  ActionIcon, Badge, Button, Card, Group, Loader, Modal, NumberInput,
  Select, SimpleGrid, Stack, Text, TextInput, Title, Alert,
} from "@mantine/core";
import { IconCar, IconEdit, IconEye, IconTrash } from "@tabler/icons-react";
import { Link } from "react-router-dom";
import { useForm } from "@mantine/form";
import {
  useCreateVehicle, useDeleteVehicle, useUpdateVehicle, useVehicles,
} from "../api/hooks";
import type { Vehicle } from "../api/types";

export default function VehicleList() {
  const { data: vehicles, isLoading } = useVehicles();
  const createVehicle = useCreateVehicle();
  const updateVehicle = useUpdateVehicle();
  const deleteVehicle = useDeleteVehicle();
  const [opened, setOpened] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState<Vehicle | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const form = useForm({
    initialValues: { make: "", model: "", type: "car", year: new Date().getFullYear(), vin: "", purchase_date: "" },
  });

  const resetForm = () => {
    form.reset();
    setEditingVehicle(null);
    setError(null);
  };

  const openCreate = () => {
    resetForm();
    setOpened(true);
  };

  const openEdit = (vehicle: Vehicle) => {
    form.setValues({
      make: vehicle.make,
      model: vehicle.model,
      type: vehicle.type,
      year: vehicle.year,
      vin: vehicle.vin ?? "",
      purchase_date: vehicle.purchase_date ?? "",
    });
    setEditingVehicle(vehicle);
    setError(null);
    setOpened(true);
  };

  const submit = form.onSubmit(async (values) => {
    // Prevent duplicate submissions
    if (isSubmitting) return;
    
    setIsSubmitting(true);
    setError(null);
    
    try {
      const payload = {
        ...values,
        vin: values.vin || null,
        purchase_date: values.purchase_date || null,
      };
      if (editingVehicle) {
        await updateVehicle.mutateAsync({ id: editingVehicle.id, ...payload });
      } else {
        await createVehicle.mutateAsync(payload);
      }
      form.reset();
      setEditingVehicle(null);
      setOpened(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "An unknown error occurred");
      console.error("Vehicle creation/editing error:", err);
    } finally {
      setIsSubmitting(false);
    }
  });

  if (isLoading) return <Loader />;

  return (
    <Stack gap="lg">
      <Group justify="space-between">
        <Title order={2}>Vehicles</Title>
        <Button onClick={() => openCreate()}>+ Add Vehicle</Button>
      </Group>

      {/* Vehicle grid: small cards with the vehicle photo, name, type and
          quick actions. One column on phones, up to four on wide desktops. */}
      <SimpleGrid cols={{ base: 1, sm: 2, md: 3, lg: 4 }}>
        {vehicles?.map((v) => (
          <Card key={v.id} withBorder padding="xs" radius="md">
            <Card.Section>
              {v.has_photo ? (
                <img
                  // photo_updated_at busts the cache so a replaced photo
                  // renders immediately (the backend also sends no-store)
                  src={`/api/v1/vehicles/${v.id}/photo?t=${encodeURIComponent(v.photo_updated_at ?? "")}`}
                  alt={`${v.year} ${v.make} ${v.model}`}
                  style={{
                    display: "block",
                    width: "100%",
                    height: 140,
                    objectFit: "cover",
                  }}
                />
              ) : (
                <div
                  aria-hidden
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    height: 140,
                    background: "var(--mantine-color-gray-0)",
                  }}
                >
                  <IconCar size={40} style={{ color: "var(--mantine-color-gray-4)" }} />
                </div>
              )}
            </Card.Section>
            <Card.Section p="sm">
              {/* Title links to the vehicle page, same as the eye button */}
              {/* color="dark" = black in light mode, white in dark mode */}
              <Link
                to={`/vehicles/${v.id}`}
                color="dark"
                style={{ display: "block", textDecoration: "none" }}
                aria-label={`View ${v.year} ${v.make} ${v.model}`}
              >
                <Text fw={600} lineClamp={1} title={`${v.year} ${v.make} ${v.model}`}>
                  {v.year} {v.make} {v.model}
                </Text>
              </Link>
              <Group justify="space-between" mt={6}>
                <Badge variant="light">{v.type}</Badge>
                <Group gap="xs">
                  <ActionIcon
                    variant="light"
                    color="green"
                    component={Link}
                    to={`/vehicles/${v.id}`}
                    aria-label={`View ${v.make} ${v.model}`}
                  >
                    <IconEye size={16} />
                  </ActionIcon>
                  <ActionIcon
                    variant="light"
                    color="blue"
                    onClick={() => openEdit(v)}
                    aria-label={`Edit ${v.make} ${v.model}`}
                  >
                    <IconEdit size={16} />
                  </ActionIcon>
                  <ActionIcon
                    variant="light"
                    color="red"
                    aria-label={`Delete ${v.make} ${v.model}`}
                    onClick={() => {
                      if (confirm(`Delete ${v.make} ${v.model}? Logs and attachments go too.`))
                        deleteVehicle.mutate(v.id);
                    }}
                  >
                    <IconTrash size={16} />
                  </ActionIcon>
                </Group>
              </Group>
            </Card.Section>
          </Card>
        ))}
      </SimpleGrid>

      {vehicles && vehicles.length === 0 && (
        <Card withBorder padding="lg">
          <Text c="dimmed" ta="center">No vehicles yet — add your first one.</Text>
        </Card>
      )}

      <Modal
        opened={opened}
        onClose={() => {
          setOpened(false);
          resetForm();
        }}
        title={editingVehicle ? "Edit Vehicle" : "Add Vehicle"}
      >
        <form onSubmit={submit}>
          <Stack gap="sm">
            {error && (
              <Alert variant="light" color="red" title="Error">
                {error}
              </Alert>
            )}
            <TextInput required label="Make" {...form.getInputProps("make")} />
            <TextInput required label="Model" {...form.getInputProps("model")} />
            <Select
              required
              label="Type"
              data={["car", "motorcycle", "truck", "van", "trailer"]}
              {...form.getInputProps("type")}
            />
            <NumberInput required label="Year" {...form.getInputProps("year")} />
            <TextInput label="VIN (optional)" {...form.getInputProps("vin")} />
            <TextInput
              label="Purchase Date (optional)"
              placeholder="YYYY-MM-DD"
              {...form.getInputProps("purchase_date")}
            />
            <Button type="submit" loading={isSubmitting || createVehicle.isPending || updateVehicle.isPending}>
              {editingVehicle ? "Update Vehicle" : "Save"}
            </Button>
          </Stack>
        </form>
      </Modal>
    </Stack>
  );
}