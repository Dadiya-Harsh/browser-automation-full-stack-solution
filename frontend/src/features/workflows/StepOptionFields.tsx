import type { FieldErrors, UseFormRegister } from "react-hook-form";

import type { StepAction } from "../../api/types";
import { Input } from "../../components/Input";
import { Select } from "../../components/Select";
import type { StepFormValues } from "./workflowHelpers";

export type StepOptionFieldsProps = {
  action: StepAction;
  register: UseFormRegister<StepFormValues>;
  errors: FieldErrors<StepFormValues>;
};

export function StepOptionFields({ action, register, errors }: StepOptionFieldsProps) {
  switch (action) {
    case "goto":
      return (
        <Input
          label="Destination URL"
          mono
          placeholder="{{workflow.start_url}}"
          hint="Supports {{workflow.start_url}} templates."
          error={errors.opt_url?.message}
          {...register("opt_url")}
        />
      );
    case "assert_text":
      return (
        <Input
          label="Expected text"
          placeholder="Thank you for your order"
          error={errors.opt_expected?.message}
          {...register("opt_expected")}
        />
      );
    case "select":
      return (
        <Select label="Match option by" {...register("opt_select_match")}>
          <option value="label">Label (visible text)</option>
          <option value="value">Value attribute</option>
        </Select>
      );
    case "upload":
      return (
        <Input
          label="File template"
          mono
          placeholder="{{profile.files.resume}}"
          error={errors.opt_file_template?.message}
          {...register("opt_file_template")}
        />
      );
    case "download":
      return (
        <Input
          label="Save as filename"
          mono
          placeholder="invoices.csv"
          error={errors.opt_save_as?.message}
          {...register("opt_save_as")}
        />
      );
    case "wait_for":
      return (
        <Select label="Wait state" {...register("opt_wait_state")}>
          <option value="visible">visible</option>
          <option value="hidden">hidden</option>
          <option value="attached">attached</option>
          <option value="detached">detached</option>
        </Select>
      );
    case "extract_table":
      return (
        <div className="space-y-3">
          <Input
            label="Output key"
            mono
            placeholder="invoices"
            error={errors.opt_output_key?.message}
            {...register("opt_output_key")}
          />
          <Input
            label="Columns"
            placeholder="Name, Amount, Due Date"
            hint="Comma-separated column headers."
            error={errors.opt_columns?.message}
            {...register("opt_columns")}
          />
        </div>
      );
    case "paginate":
      return (
        <div className="space-y-3">
          <Input
            label="Next page selector"
            mono
            placeholder="a.next"
            error={errors.opt_next_selector?.message}
            {...register("opt_next_selector")}
          />
          <Input
            label="Max pages"
            type="number"
            min={1}
            max={1000}
            error={errors.opt_max_pages?.message}
            {...register("opt_max_pages")}
          />
          <Input
            label="Repeat step numbers"
            mono
            placeholder="5, 6"
            hint="Comma-separated step numbers to repeat per page."
            error={errors.opt_repeat_steps?.message}
            {...register("opt_repeat_steps")}
          />
        </div>
      );
    default:
      return null;
  }
}
