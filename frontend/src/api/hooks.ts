import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "./client";
import type { MaintenanceLog, MaintenanceTask, Vehicle, Part, LogPartRef, VehicleNextDue } from "./types";

export function useVehicles() {
  return useQuery({
    queryKey: ["vehicles"],
    queryFn: () => apiFetch<Vehicle[]>("/api/v1/vehicles"),
  });
}

export function useVehicle(id: string) {
  return useQuery({
    queryKey: ["vehicles", id],
    queryFn: () => apiFetch<Vehicle>(`/api/v1/vehicles/${id}`),
    enabled: !!id,
  });
}

export function useVehicleNextDue(vehicleId: string) {
  return useQuery({
    queryKey: ["vehicles", vehicleId, "next-due"],
    queryFn: () => apiFetch<VehicleNextDue>(`/api/v1/vehicles/${vehicleId}/next-due`),
    enabled: !!vehicleId,
  });
}

export function useGarageNextDue() {
  return useQuery({
    queryKey: ["vehicles", "next-due"],
    queryFn: () => apiFetch<VehicleNextDue[]>("/api/v1/vehicles/next-due"),
  });
}

export function useTasks() {
  return useQuery({
    queryKey: ["tasks"],
    queryFn: () => apiFetch<MaintenanceTask[]>("/api/v1/tasks"),
  });
}

export function useVehicleLogs(vehicleId: string) {
  return useQuery({
    queryKey: ["vehicles", vehicleId, "logs"],
    queryFn: () => apiFetch<MaintenanceLog[]>(`/api/v1/vehicles/${vehicleId}/logs`),
    enabled: !!vehicleId,
  });
}

// Create payload: the read-only photo fields are not sent, and the new
// profile fields (trim/paint_code) are optional at creation time
type VehicleCreateInput = Omit<
  Vehicle,
  | "id"
  | "created_at"
  | "updated_at"
  | "has_photo"
  | "photo_updated_at"
  | "trim"
  | "paint_code"
> & Partial<Pick<Vehicle, "trim" | "paint_code">>;

export function useCreateVehicle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: VehicleCreateInput) =>
      apiFetch<Vehicle>("/api/v1/vehicles", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["vehicles"] }),
    onError: (error) => {
      // Handle potential duplicate VIN error
      console.error("Vehicle creation error:", error);
    }
  });
}

export function useUpdateVehicle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      ...data
    }: {
      id: string;
      make?: string | null;
      model?: string | null;
      type?: string | null;
      year?: number | null;
      vin?: string | null;
      purchase_date?: string | null;
      trim?: string | null;
      paint_code?: string | null;
    }) =>
      apiFetch<Vehicle>(`/api/v1/vehicles/${id}`, {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["vehicles"] }),
  });
}

export function useUploadVehiclePhoto(vehicleId: string) {
  const qc = useQueryClient();
  return useMutation({
    // FormData: let the browser set the multipart Content-Type + boundary
    // (apiFetch would hardcode application/json)
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append("file", file);
      return fetch(`/api/v1/vehicles/${vehicleId}/photo`, {
        method: "PUT",
        body: form,
      }).then(async (res) => {
        if (!res.ok) {
          let detail = `API error: ${res.status}`;
          try {
            const data = await res.json();
            if (data.detail) detail = data.detail;
          } catch {
            // keep the default message
          }
          throw new Error(detail);
        }
        return res.json() as Promise<Vehicle>;
      });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["vehicles"] }),
  });
}

export function useDeleteVehiclePhoto(vehicleId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      fetch(`/api/v1/vehicles/${vehicleId}/photo`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["vehicles"] }),
  });
}

export function useDeleteVehicle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      fetch(`/api/v1/vehicles/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["vehicles"] }),
  });
}

export function useCreateLog(vehicleId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: {
      // The tasks performed in this log (one or more)
      task_ids: string[];
      mileage: number;
      performed_on: string;
      cost?: number;
      labor_cost?: number;
      notes?: string;
      parts_used?: LogPartRef[] | null;
    }) =>
      apiFetch<MaintenanceLog>(`/api/v1/vehicles/${vehicleId}/logs`, {
        method: "POST",
        body: JSON.stringify(data),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["vehicles", vehicleId, "logs"] });
      // A new log moves the task's next due date forward
      qc.invalidateQueries({ queryKey: ["vehicles", vehicleId, "next-due"] });
      qc.invalidateQueries({ queryKey: ["vehicles", "next-due"] });
      // Parts used in the log decrement inventory, so refresh the parts list
      qc.invalidateQueries({ queryKey: ["parts"] });
    },
  });
}

export function useUpdateLog(vehicleId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      logId,
      ...data
    }: {
      logId: string;
      // Replaces the log's full task set when provided (at least one)
      task_ids?: string[];
      mileage?: number;
      performed_on?: string;
      cost?: number | null;
      labor_cost?: number | null;
      notes?: string | null;
      parts_used?: LogPartRef[] | null;
    }) =>
      apiFetch<MaintenanceLog>(`/api/v1/logs/${logId}`, {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["vehicles", vehicleId, "logs"] });
      // Log edits move the task's next due date
      qc.invalidateQueries({ queryKey: ["vehicles", vehicleId, "next-due"] });
      qc.invalidateQueries({ queryKey: ["vehicles", "next-due"] });
      // Parts used in the log change inventory, so refresh the parts list
      qc.invalidateQueries({ queryKey: ["parts"] });
    },
  });
}

export function useDeleteLog(vehicleId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (logId: string) =>
      fetch(`/api/v1/logs/${logId}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["vehicles", vehicleId, "logs"] });
      // Deleting a log may move the task's next due date back
      qc.invalidateQueries({ queryKey: ["vehicles", vehicleId, "next-due"] });
      qc.invalidateQueries({ queryKey: ["vehicles", "next-due"] });
      // Deleting a log returns its parts to inventory, so refresh the parts list
      qc.invalidateQueries({ queryKey: ["parts"] });
    },
  });
}

export function useCreateTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { name: string; description?: string | null; interval_miles?: number | null; interval_months?: number | null }) => {
      // Convert empty strings to null for optional numeric fields to avoid validation errors
      const processedData = {
        ...data,
        interval_miles: typeof data.interval_miles === "string" && data.interval_miles === "" ? null : data.interval_miles,
        interval_months: typeof data.interval_months === "string" && data.interval_months === "" ? null : data.interval_months,
      };
      return apiFetch<MaintenanceTask>("/api/v1/tasks", {
        method: "POST",
        body: JSON.stringify(processedData),
      });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["tasks"] }),
  });
}

export function useUpdateTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      ...data
    }: {
      id: string;
      name?: string | null;
      description?: string | null;
      interval_miles?: number | null;
      interval_months?: number | null;
    }) =>
      apiFetch<MaintenanceTask>(`/api/v1/tasks/${id}`, {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["tasks"] }),
  });
}

export function useDeleteTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      fetch(`/api/v1/tasks/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["tasks"] }),
  });
}

export function useParts() {
  return useQuery({
    queryKey: ["parts"],
    queryFn: () => apiFetch<Part[]>("/api/v1/parts"),
  });
}

export function useCreatePart() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Omit<Part, "id">) =>
      apiFetch<Part>("/api/v1/parts", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["parts"] }),
  });
}

export function useUpdatePart() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: Part) =>
      apiFetch<Part>(`/api/v1/parts/${id}`, {
        method: "PUT",
        body: JSON.stringify(data),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["parts"] }),
  });
}

export function useDeletePart() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      fetch(`/api/v1/parts/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["parts"] }),
  });
}