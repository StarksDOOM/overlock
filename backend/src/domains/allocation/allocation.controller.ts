import {
  Body,
  Controller,
  Get,
  Header,
  Path,
  Post,
  Query,
  Request,
  Route,
  Security,
  SuccessResponse,
  Tags,
} from "tsoa";
import { Request as ExpressRequest } from "express";
import { JwtPayload } from "../../auth/authentication";
import { allocationService } from "./allocation.service";
import {
  AllocateRequest,
  AllocationRecord,
  AllocationResult,
  CreateInventoryRequest,
  InventoryItem,
  LedgerAuditSnapshot,
} from "./allocation.types";

@Route("v1")
@Tags("Allocation")
export class AllocationController extends Controller {
  @Get("inventory")
  public async listInventory(): Promise<InventoryItem[]> {
    return allocationService.listInventory();
  }

  @Get("inventory/{id}")
  public async getInventory(@Path() id: string): Promise<InventoryItem> {
    return allocationService.getInventoryById(id);
  }

  @Post("inventory")
  @Security("jwt")
  @SuccessResponse("201", "Created")
  public async createInventory(@Body() body: CreateInventoryRequest): Promise<InventoryItem> {
    this.setStatus(201);
    return allocationService.createInventory(body);
  }

  @Get("allocations")
  public async listAllocations(@Query() inventoryId?: string): Promise<AllocationRecord[]> {
    return allocationService.listAllocations(inventoryId);
  }

  @Post("allocations")
  @Security("jwt")
  @SuccessResponse("201", "Created")
  public async allocate(
    @Body() body: AllocateRequest,
    @Request() req: ExpressRequest & { user: JwtPayload },
    @Header("X-Idempotency-Key") idempotencyKey?: string
  ): Promise<AllocationResult> {
    const result = await allocationService.allocate(
      { ...body, user_id: req.user.sub },
      idempotencyKey
    );
    this.setStatus(result.idempotent_replay ? 200 : 201);
    return result;
  }

  @Post("allocations/{id}/settle")
  @Security("jwt")
  public async settle(@Path() id: string): Promise<AllocationResult> {
    return allocationService.settle(id);
  }

  @Post("allocations/{id}/release")
  @Security("jwt")
  public async release(@Path() id: string): Promise<AllocationResult> {
    return allocationService.release(id);
  }

  @Get("audit")
  public async getAudit(): Promise<LedgerAuditSnapshot> {
    return allocationService.getLedgerAudit();
  }
}
